import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { teamWork } from "@/lib/awareness";

const RUN_LABEL: Record<string, string> = { plan: "Planner", build: "Builder", review: "Reviewer", qa: "QA", setup: "Setup", verify: "Verifier", ask: "Agent" };

/** One live view of the team's agents: who owns each, what it's doing now, which files it's touching, who's watching. */
export async function agentsBoard(workspaceId: string, prefix: string) {
  const work = await teamWork(workspaceId);
  const ids = work.map((w) => w.taskId);
  if (!ids.length) return { agents: [], files: [] as { path: string; tasks: string[] }[] };
  const [runs, steps, viewers] = await Promise.all([
    db.select().from(t.agentRuns).where(inArray(t.agentRuns.taskId, ids)).orderBy(desc(t.agentRuns.createdAt)),
    db.select({ taskId: t.runSteps.taskId, summary: t.runSteps.summary, kind: t.runSteps.kind, at: t.runSteps.createdAt })
      .from(t.runSteps).where(inArray(t.runSteps.taskId, ids)).orderBy(desc(t.runSteps.createdAt)).limit(400),
    db.select().from(t.taskViewers).where(and(inArray(t.taskViewers.taskId, ids), gt(t.taskViewers.seenAt, new Date(Date.now() - 15_000)))),
  ]);
  const agents = work.map((w) => {
    const run = runs.find((r) => r.taskId === w.taskId);
    const live = run && (run.status === "running" || run.status === "queued");
    const last = steps.find((s) => s.taskId === w.taskId);
    return {
      taskId: w.taskId, key: `${prefix}-${w.number}`, number: w.number, title: w.title, owner: w.owner, status: w.status,
      agent: live ? `${RUN_LABEL[run!.kind] ?? "Agent"}${run!.status === "queued" ? " (queued)" : ""}` : null,
      startedAt: live ? run!.startedAt ?? run!.createdAt : null,
      doing: live ? last?.summary ?? "Starting…" : waitingOn(w.status, run?.status),
      model: run?.model ?? null,
      files: [...new Set([...w.touched, ...w.planned])].slice(0, 20),
      watching: viewers.filter((v) => v.taskId === w.taskId).map((v) => v.name),
    };
  }).sort((a, b) => Number(!!b.agent) - Number(!!a.agent));
  // Files more than one task is changing: where collisions will happen.
  const byFile = new Map<string, string[]>();
  for (const a of agents) for (const f of a.files) byFile.set(f, [...(byFile.get(f) ?? []), a.key]);
  const files = [...byFile.entries()].filter(([, k]) => k.length > 1).map(([path, tasks]) => ({ path, tasks }));
  return { agents, files };
}

function waitingOn(status: string, last?: string) {
  if (last === "failed") return "Last run failed";
  if (status === "planning") return "Waiting for the team: plan or questions";
  if (status === "in_review") return "Built. Waiting for review and merge";
  return "Idle";
}
