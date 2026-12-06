import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db, t } from "@/db";

type TaskLite = Pick<typeof t.tasks.$inferSelect, "status" | "prState">;

/** Whether a past task is a good example: the team kept its change. */
export function outcome(task: TaskLite, hasBuild: boolean, kind: string): "good" | "bad" | "open" {
  if (task.prState === "reverted" || task.prState === "closed" || task.status === "cancelled") return "bad";
  if (task.prState === "merged" || task.status === "done") return "good";
  if (kind === "plan" && hasBuild) return "good"; // the plan was approved and built
  if (kind === "ask") return "good";
  return "open";
}

/** Past tasks an eval can replay: ones with a recorded build to compare against, kept changes first. */
export async function evalCandidates(workspaceId: string) {
  const rows = await db.select({ id: t.tasks.id, number: t.tasks.number, title: t.tasks.title, status: t.tasks.status, prState: t.tasks.prState, readiness: t.tasks.readinessScore, size: t.tasks.size, updatedAt: t.tasks.updatedAt })
    .from(t.tasks).where(and(eq(t.tasks.workspaceId, workspaceId), eq(t.tasks.kind, "change"), isNotNull(t.tasks.baseSha), isNotNull(t.tasks.lastDiff)))
    .orderBy(desc(t.tasks.updatedAt)).limit(200);
  const rank = (r: (typeof rows)[number]) => (r.prState === "merged" ? 0 : r.status === "done" ? 1 : r.status === "in_review" ? 2 : 3);
  return rows.filter((r) => r.status !== "cancelled" && r.prState !== "reverted").sort((a, b) => rank(a) - rank(b));
}

export async function evalSummaries(workspaceId: string) {
  const evals = await db.select().from(t.evals).where(eq(t.evals.workspaceId, workspaceId)).orderBy(desc(t.evals.createdAt)).limit(30);
  if (!evals.length) return [];
  const cases = await db.select().from(t.evalCases).where(inArray(t.evalCases.evalId, evals.map((e) => e.id)));
  return evals.map((e) => {
    const mine = cases.filter((c) => c.evalId === e.id);
    return { ...e, ...summarize(mine) };
  });
}

export function summarize(cases: (typeof t.evalCases.$inferSelect)[]) {
  const done = cases.filter((c) => c.status === "done");
  const tested = done.filter((c) => c.testsPassed != null);
  return {
    total: cases.length,
    done: done.length,
    failed: cases.filter((c) => c.status === "failed").length,
    open: cases.filter((c) => c.status === "queued" || c.status === "running").length,
    avgScore: done.length ? Math.round(done.reduce((a, c) => a + (c.score ?? 0), 0) / done.length) : null,
    finishedRate: done.length ? Math.round((done.filter((c) => c.finished).length / done.length) * 100) : null,
    testsRate: tested.length ? Math.round((tested.filter((c) => c.testsPassed).length / tested.length) * 100) : null,
    tokens: cases.reduce((a, c) => a + c.inputTokens + c.outputTokens, 0),
    avgMs: done.length ? Math.round(done.reduce((a, c) => a + (c.durationMs ?? 0), 0) / done.length) : null,
  };
}

/** Recorded agent conversations, split by whether the team kept the work. */
export async function traceStats(workspaceId: string) {
  const rows = await db.select({ kind: t.traces.kind, model: t.traces.model, status: t.tasks.status, prState: t.tasks.prState, taskId: t.traces.taskId })
    .from(t.traces).innerJoin(t.tasks, eq(t.tasks.id, t.traces.taskId)).where(eq(t.traces.workspaceId, workspaceId));
  const built = await builtTasks(workspaceId);
  const by = { good: 0, bad: 0, open: 0 };
  const kinds: Record<string, number> = {};
  for (const r of rows) {
    by[outcome(r, built.has(r.taskId), r.kind)]++;
    kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  }
  return { total: rows.length, ...by, kinds };
}

export async function builtTasks(workspaceId: string) {
  const { rows } = await db.execute<{ task_id: string }>(sql`
    select distinct r.task_id from agent_runs r join tasks k on k.id = r.task_id
    where k.workspace_id = ${workspaceId} and r.kind = 'build' and r.status = 'done'`);
  return new Set(rows.map((r) => r.task_id));
}
