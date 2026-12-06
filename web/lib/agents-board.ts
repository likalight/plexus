import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { teamWork } from "@/lib/awareness";
import { agentName } from "@/lib/agent-meta";

const ROLE: Record<string, string> = { plan: "Planner", build: "Builder", review: "Reviewer", qa: "QA", ask: "Agent" };
const engine = (m: string | null | undefined) => !m ? "" : m.startsWith("claude-code:") ? `Claude Code · ${m.split(":")[1].replace("claude-", "")}`
  : m.startsWith("codex:") ? "Codex" : m.startsWith("mock:") ? "Demo model" : m.replace(/^[\w-]+:/, "");

/**
 * The team's agents as a map: repository → task → the named agents working on it (planner, builder, reviewer, QA),
 * with what each is doing now, the files each task touches, who's watching, and where tasks collide.
 */
export async function agentsBoard(workspaceId: string, prefix: string) {
  const work = await teamWork(workspaceId);
  const ids = work.map((w) => w.taskId);
  const repoRows = await db.select({ id: t.repos.id, name: t.repos.fullName }).from(t.repos).where(eq(t.repos.workspaceId, workspaceId));
  if (!ids.length) return { repos: [] as Repo[], files: [] as { path: string; tasks: string[] }[], running: 0, waiting: 0 };
  const [runs, steps, viewers, waits, chat] = await Promise.all([
    db.select().from(t.agentRuns).where(inArray(t.agentRuns.taskId, ids)).orderBy(desc(t.agentRuns.createdAt)),
    db.select({ runId: t.runSteps.runId, summary: t.runSteps.summary }).from(t.runSteps).where(inArray(t.runSteps.taskId, ids)).orderBy(desc(t.runSteps.createdAt)).limit(600),
    db.select().from(t.taskViewers).where(and(inArray(t.taskViewers.taskId, ids), gt(t.taskViewers.seenAt, new Date(Date.now() - 15_000)))),
    db.select({ taskId: t.approvals.taskId }).from(t.approvals).where(and(inArray(t.approvals.taskId, ids), eq(t.approvals.status, "pending"))),
    db.select().from(t.hiveMessages).where(inArray(t.hiveMessages.taskId, ids)).orderBy(desc(t.hiveMessages.createdAt)).limit(200),
  ]);
  let running = 0;
  const tasks = work.map((w) => {
    const lanes = runs.filter((x) => x.taskId === w.taskId && x.lane);
    const round = lanes.length ? Math.max(...lanes.map((x) => +x.createdAt)) : 0;
    const hiveAgents = lanes.filter((x) => +x.createdAt > round - 5_000).map((r) => {
      const live = r.status === "running" || r.status === "queued";
      if (live) running++;
      const last = steps.find((x) => x.runId === r.id);
      return { name: r.lane!, role: "Hive", engine: engine(r.model), active: live, doing: live ? last?.summary ?? "Starting…" : r.status === "failed" ? "Failed" : "Done with its part" };
    });
    const agents = (["plan", "build", "review", "qa"] as const).flatMap((kind) => {
      const r = runs.find((x) => x.taskId === w.taskId && x.kind === kind && !x.lane);
      if (!r) return [];
      const live = r.status === "running" || r.status === "queued";
      if (live) running++;
      const last = steps.find((x) => x.runId === r.id);
      return [{ name: agentName(w.taskId, kind), role: ROLE[kind], engine: engine(r.model), active: live,
        doing: live ? (r.status === "queued" ? "Queued" : last?.summary ?? "Starting…") : r.status === "failed" ? "Last run failed" : last?.summary ?? "Done" }];
    });
    return {
      taskId: w.taskId, key: `${prefix}-${w.number}`, number: w.number, title: w.title, owner: w.owner, status: w.status, repoId: w.repoId, mode: w.mode,
      files: [...new Set([...w.touched, ...w.planned])].slice(0, 20),
      watching: viewers.filter((v) => v.taskId === w.taskId).map((v) => v.name),
      waitingOnApproval: waits.some((x) => x.taskId === w.taskId),
      agents: [...agents, ...hiveAgents],
      hiveChat: chat.filter((m) => m.taskId === w.taskId).slice(0, 3).reverse().map((m) => ({ from: m.fromName, to: m.toName, body: m.body.slice(0, 160) })),
    };
  });
  const repos: Repo[] = repoRows.map((r) => ({ id: r.id, name: r.name.replace(/^local:.*\//, ""), tasks: tasks.filter((x) => x.repoId === r.id) }))
    .filter((r) => r.tasks.length);
  const loose = tasks.filter((x) => !x.repoId);
  if (loose.length) repos.push({ id: "none", name: "No repository", tasks: loose });
  const byFile = new Map<string, string[]>();
  for (const x of tasks) for (const f of x.files) byFile.set(f, [...(byFile.get(f) ?? []), x.key]);
  const files = [...byFile.entries()].filter(([, k]) => k.length > 1).map(([path, keys]) => ({ path, tasks: keys }));
  return { repos, files, running, waiting: tasks.filter((x) => !x.agents.some((a) => a.active)).length };
}

type Repo = { id: string; name: string; tasks: { taskId: string; key: string; number: number; title: string; owner: string; status: string; repoId: string | null; mode: string;
  files: string[]; watching: string[]; waitingOnApproval: boolean; agents: { name: string; role: string; engine: string; active: boolean; doing: string }[];
  hiveChat: { from: string; to: string | null; body: string }[] }[] };
