/**
 * Permission modes and approvals. A task's agents run in one of four modes:
 *   plan     - read and plan only; nothing is edited or run
 *   request  - ask the team before every edit and every command
 *   allow    - edit files freely, ask before running commands
 *   full     - act without asking (sandboxed either way)
 * When an agent must ask, it files an approval and waits; any teammate on the task can approve or deny it.
 */
import { and, asc, eq } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";

import { EFFORTS, MODES, type Effort, type Mode } from "@/lib/agent-meta";
export { EFFORTS, MODES, MODE_INFO, type Effort, type Mode } from "@/lib/agent-meta";

export const asMode = (m: string | null | undefined): Mode => (MODES.includes(m as Mode) ? (m as Mode) : "full");
export const asEffort = (e: string | null | undefined): Effort => (EFFORTS.includes(e as Effort) ? (e as Effort) : "medium");

/** Whether an action of this kind needs the team's OK in this mode. Plan mode never reaches here: it gets no editing tools. */
export const needsApproval = (mode: Mode, kind: "edit" | "command") =>
  mode === "request" || (mode === "allow" && kind === "command");

export async function requestApproval(a: { taskId: string; runId: string; kind: "edit" | "command"; summary: string; detail?: string; externalKey?: string }) {
  const [row] = await db.insert(t.approvals).values({
    taskId: a.taskId, runId: a.runId, kind: a.kind, summary: a.summary.slice(0, 300), detail: a.detail?.slice(0, 20000), externalKey: a.externalKey ?? null,
  }).onConflictDoNothing().returning();
  await notifyTask(a.taskId, "approval");
  return row ?? null;
}

/** Wait for a teammate's answer. Gives up (and records it as expired) after `timeoutMs`. */
export async function waitForDecision(id: string, timeoutMs: number, cancelled: () => Promise<boolean>): Promise<"approved" | "denied" | "expired"> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const [a] = await db.select({ status: t.approvals.status }).from(t.approvals).where(eq(t.approvals.id, id));
    if (a?.status === "approved" || a?.status === "denied") return a.status;
    if (await cancelled()) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  await db.update(t.approvals).set({ status: "expired", decidedAt: new Date() }).where(and(eq(t.approvals.id, id), eq(t.approvals.status, "pending")));
  return "expired";
}

export async function decide(id: string, taskId: string, userId: string, approve: boolean) {
  const [a] = await db.update(t.approvals)
    .set({ status: approve ? "approved" : "denied", decidedBy: userId, decidedAt: new Date() })
    .where(and(eq(t.approvals.id, id), eq(t.approvals.taskId, taskId), eq(t.approvals.status, "pending")))
    .returning();
  if (a) await notifyTask(taskId, "approval");
  return a ?? null;
}

export const pendingApprovals = (taskId: string) =>
  db.select().from(t.approvals).where(and(eq(t.approvals.taskId, taskId), eq(t.approvals.status, "pending"))).orderBy(asc(t.approvals.createdAt));

/** How long an agent waits for an answer before carrying on without that action. */
export const APPROVAL_TIMEOUT_MS = 10 * 60_000;

/**
 * Coding agents (Claude Code) ask through a hook that runs before each gated tool: it drops a request file
 * and waits for a decision file. Plexus turns request files into approvals and writes the answers back.
 */
export function hookScript(dir: string) {
  return `#!/bin/bash
# Plexus approval hook: ask the team before this tool runs.
d=${JSON.stringify(dir)}; mkdir -p "$d"; id=$(date +%s%N)
cat > "$d/$id.req"
for i in $(seq 1 ${Math.round(APPROVAL_TIMEOUT_MS / 1000)}); do
  [ -f "$d/$id.ok" ] && exit 0
  if [ -f "$d/$id.no" ]; then echo "The team declined this action. $(cat "$d/$id.no") Find another way or explain what you need." >&2; exit 2; fi
  sleep 1
done
echo "Nobody on the team answered this request in time, so it did not run. Carry on without it or explain what you need." >&2; exit 2
`;
}

/** The tools that go through the hook in each mode (Claude Code tool names). */
export const hookMatcher = (mode: Mode) => (mode === "request" ? "Edit|MultiEdit|Write|NotebookEdit|Bash" : mode === "allow" ? "Bash" : null);

/** A one-line description of a Claude Code tool call for the approval card. */
export function describeToolCall(raw: string): { kind: "edit" | "command"; summary: string; detail: string } {
  try {
    const j = JSON.parse(raw) as { tool_name?: string; tool_input?: Record<string, unknown> };
    const i = j.tool_input ?? {};
    const path = String(i.file_path ?? i.notebook_path ?? "").replace(/^.*\/(?:sandbox|work|repo)\//, "");
    if (j.tool_name === "Bash") return { kind: "command", summary: `Run: ${String(i.command ?? "").slice(0, 200)}`, detail: String(i.description ?? i.command ?? "") };
    return { kind: "edit", summary: `${j.tool_name === "Write" ? "Write" : "Edit"} ${path || "a file"}`, detail: String(i.new_string ?? i.content ?? "").slice(0, 4000) };
  } catch {
    return { kind: "command", summary: "An action", detail: raw.slice(0, 2000) };
  }
}
