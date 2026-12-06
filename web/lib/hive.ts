/**
 * Hive: several named agents build one task at the same time, toward a shared goal, and talk to each other.
 * The lead splits the approved plan into parts (one per agent, up to the task's cap). Each part runs as a "lane"
 * build in the task's sandbox, in parallel. Agents message each other through the Hive chat, which the whole
 * team can read. When the last lane finishes, the build is wrapped up as usual and the reviewer checks the
 * shared goal's acceptance criteria.
 */
import { and, asc, eq, gt, inArray, isNotNull, or, isNull, ne } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import type { Hive } from "@/db/schema";
import { HIVE_MAX } from "@/lib/agent-meta";
import { chat, splitModel, type Tool } from "@/lib/llm";

export const hiveOn = (h: Hive | null | undefined) => !!h?.on;

export function normalizeHive(h: Partial<Hive> | null | undefined): Hive {
  return {
    on: !!h?.on,
    cap: Math.min(HIVE_MAX, Math.max(2, Math.round(Number(h?.cap) || 3))),
    goal: String(h?.goal ?? "").slice(0, 2000),
    criteria: (h?.criteria ?? []).slice(0, 10).map((c) => ({ text: String(c.text).slice(0, 300), met: c.met ?? null, evidence: c.evidence })),
  };
}

export async function postHive(taskId: string, fromName: string, body: string, toName: string | null = null) {
  await db.insert(t.hiveMessages).values({ taskId, fromName, toName, body: body.slice(0, 4000) });
  await notifyTask(taskId, "hive");
}

const seen = new Map<string, Date>();
/** Hive messages for this lane (addressed to it or to everyone) since it last looked. */
export async function hiveInbox(run: { id: string; taskId: string; lane: string | null; startedAt: Date | null }) {
  if (!run.lane) return [];
  const since = seen.get(run.id) ?? run.startedAt ?? new Date(0);
  const rows = await db.select().from(t.hiveMessages).where(and(
    eq(t.hiveMessages.taskId, run.taskId), gt(t.hiveMessages.createdAt, since), ne(t.hiveMessages.fromName, run.lane),
    or(isNull(t.hiveMessages.toName), eq(t.hiveMessages.toName, run.lane)),
  )).orderBy(asc(t.hiveMessages.createdAt));
  if (rows.length) seen.set(run.id, rows[rows.length - 1].createdAt);
  return rows.map((r) => `${r.fromName}${r.toName ? ` → you` : " → everyone"}: ${r.body}`);
}

/** True once every lane of this Hive round has finished (this run included). */
export async function lastLane(taskId: string, runId: string) {
  const open = await db.select({ id: t.agentRuns.id }).from(t.agentRuns)
    .where(and(eq(t.agentRuns.taskId, taskId), isNotNull(t.agentRuns.lane), ne(t.agentRuns.id, runId), inArray(t.agentRuns.status, ["queued", "running"])));
  return open.length === 0;
}

type Part = { title: string; brief: string };

/** Split the approved plan into at most `cap` parts that can be built side by side. */
export async function splitWork(o: { modelId: string; apiKey: string | null; cap: number; request: string; planMd: string; goal: string }): Promise<Part[]> {
  const { provider } = splitModel(o.modelId);
  const viaModel = provider !== "mock" && !o.modelId.startsWith("claude-code:") && !o.modelId.startsWith("codex:") && (o.apiKey || provider === "custom");
  if (viaModel) {
    try {
      const tool: Tool = { name: "split_work", description: "Split the work into parts that separate agents can build at the same time without editing the same files.", input_schema: {
        type: "object", required: ["parts"], properties: { parts: { type: "array", maxItems: o.cap, items: { type: "object", required: ["title", "brief"], properties: {
          title: { type: "string", description: "Short name for this part" },
          brief: { type: "string", description: "What this agent builds, which files it owns, and what it must agree with the others on." } } } } } } };
      const r = await chat({ modelId: o.modelId, apiKey: o.apiKey, tools: [tool], maxTokens: 3000,
        system: "You lead a small team of coding agents. Split an approved plan into independent parts so agents can work in parallel with minimal file overlap. Prefer fewer, meaningful parts over many tiny ones.",
        messages: [{ role: "user", content: [{ type: "text", text: `Request: ${o.request}\n\nShared goal: ${o.goal || "(none)"}\n\nApproved plan:\n${o.planMd}\n\nSplit into at most ${o.cap} parts. Call split_work.` }] }] });
      const call = r.content.find((b) => b.type === "tool_use") as { input?: { parts?: Part[] } } | undefined;
      const parts = (call?.input?.parts ?? []).filter((p) => p?.title && p?.brief).slice(0, o.cap);
      if (parts.length >= 2) return parts;
    } catch { /* fall back to the plan's steps */ }
  }
  // Without a model to ask: divide the plan's numbered steps between the agents.
  const steps = [...o.planMd.matchAll(/^\s*(?:\d+[.)]|[-*])\s+(.+)$/gm)].map((m) => m[1].trim()).filter((x) => x.length > 3).slice(0, 12);
  const n = Math.max(2, Math.min(o.cap, steps.length || 2));
  const groups: string[][] = Array.from({ length: n }, () => []);
  steps.forEach((st, i) => groups[i % n].push(st));
  return groups.map((g, i) => ({
    title: g[0]?.slice(0, 60) ?? `Part ${i + 1}`,
    brief: g.length ? `Own these steps of the plan:\n${g.map((x) => `- ${x}`).join("\n")}` : "Support the others: review their changes and fill any gaps.",
  }));
}

export const HIVE_TOOL: Tool = {
  name: "hive_message",
  description: "Message the other agents in your Hive (the team can read it too). Use it to agree who edits which file, hand over, ask a question, or say you're done with a shared piece.",
  input_schema: { type: "object", required: ["body"], properties: {
    to: { type: "string", description: "Another agent's name, or leave out to message every agent." },
    body: { type: "string" },
  } },
};
