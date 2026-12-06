import { eq, sql } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import { audit } from "./audit";

/** Create a task with the next workspace key and queue its planning run. */
export async function createTask(input: {
  workspaceId: string; title: string; description?: string; priority?: "high" | "medium" | "low";
  labels?: string[]; repoId?: string | null; model?: string | null; createdBy?: string | null;
  source?: string; sourceRef?: string | null; actorLabel: string;
  /** Start from an existing plan instead of queueing a planning run. */
  plan?: Pick<typeof t.plans.$inferInsert, "bodyMd" | "variants" | "brief">;
  /**
   * "ask" makes a question thread answered by a read-only agent instead of a change.
   * "support" and "memory" are hidden threads behind a support investigation or a memory re-check:
   * they run the same read-only agent but never appear on the board or in Ask.
   */
  kind?: "change" | "ask" | "support" | "memory";
}) {
  // Each teammate's tasks run on their own Claude or ChatGPT plan when they've connected one.
  const personal = input.model ? null : await personalModel(input.workspaceId, input.createdBy);
  return db.transaction(async (tx) => {
    const [ws] = await tx.update(t.workspaces)
      .set({ taskCounter: sql`${t.workspaces.taskCounter} + 1` })
      .where(eq(t.workspaces.id, input.workspaceId)).returning();
    let repoId = input.repoId ?? null;
    if (!repoId) {
      const [r] = await tx.select().from(t.repos).where(eq(t.repos.workspaceId, ws.id)).limit(1);
      repoId = r?.id ?? null;
    }
    const model = input.model || personal || ws.defaultModel;
    const [task] = await tx.insert(t.tasks).values({
      workspaceId: ws.id, number: ws.taskCounter, title: input.title.slice(0, 200),
      description: input.description ?? input.title, priority: input.priority ?? "medium",
      labels: input.labels ?? [], repoId, model, createdBy: input.createdBy ?? null,
      source: input.source ?? "web", sourceRef: input.sourceRef ?? null, kind: input.kind ?? "change",
      status: input.kind && input.kind !== "change" ? "in_progress" : "planning",
    }).returning();
    await tx.insert(t.messages).values({
      taskId: task.id, author: input.createdBy ? "user" : "system", userId: input.createdBy ?? null,
      body: input.description || input.title,
    });
    if (input.plan) await tx.insert(t.plans).values({ taskId: task.id, version: 1, ...input.plan });
    else await tx.insert(t.agentRuns).values({ taskId: task.id, kind: input.kind && input.kind !== "change" ? "ask" : "plan", model });
    await audit({ workspaceId: ws.id, actorId: input.createdBy, actorLabel: input.actorLabel,
      action: "task.created", taskId: task.id, meta: { source: task.source } }, tx);
    return { task, key: `${ws.taskPrefix}-${task.number}` };
  });
}

export async function queueRun(taskId: string, kind: "plan" | "build" | "review" | "qa" | "setup" | "verify" | "ask" | "snapshot", model: string) {
  const [run] = await db.insert(t.agentRuns).values({ taskId, kind, model }).returning();
  await notifyTask(taskId, "run");
  return run;
}

export const taskKey = (prefix: string, n: number) => `${prefix}-${n}`;

/** The first task in every workspace: survey and verify the repo's environment (setup → verify runs). */
export async function createSetupTask(workspaceId: string, repoId: string, userId: string, model: string) {
  return db.transaction(async (tx) => {
    const [ws] = await tx.update(t.workspaces).set({ taskCounter: sql`${t.workspaces.taskCounter} + 1` })
      .where(eq(t.workspaces.id, workspaceId)).returning();
    const [task] = await tx.insert(t.tasks).values({
      workspaceId, number: ws.taskCounter, kind: "setup", title: "Set up preview environment",
      description: "Survey the repository, get it running, and verify the setup from a clean checkout.",
      status: "in_progress", repoId, model, createdBy: userId, labels: ["setup"],
    }).returning();
    await tx.insert(t.agentRuns).values({ taskId: task.id, kind: "setup", model });
    return task;
  });
}

/** Task kinds people see on the board, Home and Inbox. Ask, support and memory threads live elsewhere. */
export const VISIBLE_KINDS = ["change", "setup"] as const;
export const isHiddenKind = (k: string) => k === "support" || k === "memory";

/**
 * The model for a task someone starts, when they've connected their own plan (Settings → You, or the laptop connect command):
 * Claude Code on their Claude plan, else Codex on their ChatGPT plan. Null means use the workspace default.
 */
export async function personalModel(workspaceId: string, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const creds = (await db.select({ p: t.userCredentials.provider }).from(t.userCredentials).where(eq(t.userCredentials.userId, userId))).map((r) => r.p);
  if (!creds.length) return null;
  const [ws] = await db.select({ m: t.workspaces.defaultModel }).from(t.workspaces).where(eq(t.workspaces.id, workspaceId));
  if (ws?.m.startsWith("claude-code:") && creds.includes("claude")) return ws.m;
  if (ws?.m.startsWith("codex:") && creds.includes("codex")) return ws.m;
  if (creds.includes("claude")) return "claude-code:claude-sonnet-5-5";
  if (creds.includes("codex")) return "codex:default";
  return null;
}
