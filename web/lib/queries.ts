import { overlapsFor } from "@/lib/awareness";
import { pendingApprovals } from "@/lib/approvals";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { mergeGate, mustRequestPr } from "./rules";

export async function userNames(ids: (string | null)[]) {
  const list = [...new Set(ids.filter(Boolean))] as string[];
  if (!list.length) return new Map<string, string>();
  const rows = await db.select({ id: t.users.id, name: t.users.name, email: t.users.email }).from(t.users).where(inArray(t.users.id, list));
  return new Map(rows.map((r) => [r.id, r.name ?? r.email ?? "Someone"]));
}

/** Everything the task page needs, in one payload. */
export async function taskState(taskId: string, viewer: { userId: string; role: "builder" | "approver" | "admin" }) {
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, taskId));
  if (!task) return null;
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  const [repo] = task.repoId ? await db.select().from(t.repos).where(eq(t.repos.id, task.repoId)) : [];
  const [plans, messages, runs, steps, artifacts] = await Promise.all([
    db.select().from(t.plans).where(eq(t.plans.taskId, taskId)).orderBy(desc(t.plans.version)),
    db.select().from(t.messages).where(eq(t.messages.taskId, taskId)).orderBy(asc(t.messages.createdAt)),
    db.select().from(t.agentRuns).where(eq(t.agentRuns.taskId, taskId)).orderBy(asc(t.agentRuns.createdAt)),
    db.select().from(t.runSteps).where(eq(t.runSteps.taskId, taskId)).orderBy(asc(t.runSteps.createdAt)),
    db.select().from(t.artifacts).where(eq(t.artifacts.taskId, taskId)).orderBy(desc(t.artifacts.createdAt)),
  ]);
  const names = await userNames([...messages.map((m) => m.userId), task.createdBy]);
  const [gate, team, reviews] = await Promise.all([
    mergeGate(task, viewer.role, viewer.userId),
    db.select({ userId: t.members.userId, discipline: t.members.discipline, name: t.users.name, email: t.users.email })
      .from(t.members).innerJoin(t.users, eq(t.members.userId, t.users.id)).where(eq(t.members.workspaceId, ws.id)),
    db.select().from(t.reviews).where(eq(t.reviews.taskId, taskId)).orderBy(desc(t.reviews.createdAt)).limit(10),
  ]);
  return {
    task: { ...task, key: `${ws.taskPrefix}-${task.number}`, createdByName: task.createdBy ? names.get(task.createdBy) ?? null : null },
    workspace: { id: ws.id, slug: ws.slug, name: ws.name },
    projects: await db.select({ id: t.projects.id, name: t.projects.name, color: t.projects.color }).from(t.projects).where(eq(t.projects.workspaceId, ws.id)),
    repo: repo ? {
      id: repo.id, provider: repo.provider, fullName: repo.fullName, defaultBranch: repo.defaultBranch, setupStatus: repo.setupStatus,
      setupBrief: repo.setupBrief, verification: repo.verification, hasPreview: repo.hasPreview,
      setupScript: repo.setupScript, testCommand: repo.testCommand, devCommand: repo.devCommand,
      isLocal: repo.fullName.startsWith("local:"),
      snapshotStatus: repo.snapshotStatus, snapshotAt: repo.snapshotAt, snapshotStale: repo.snapshotOf !== repo.setupScript,
    } : null,
    plans,
    messages: messages.map((m) => ({ ...m, userName: m.userId ? names.get(m.userId) ?? null : null })),
    runs: runs.map(({ error, ...r }) => ({ ...r, error: error?.slice(0, 600) ?? null })),
    steps: steps.map(({ detail, ...s }) => ({ ...s, detail: detail?.slice(0, 4000) ?? null })),
    artifacts,
    gate,
    reviews,
    team: team.map((m) => ({ userId: m.userId, discipline: m.discipline, name: m.name ?? m.email ?? "Someone" })),
    myDiscipline: team.find((m) => m.userId === viewer.userId)?.discipline ?? "engineering",
    prNeedsApproval: mustRequestPr(ws.rules, viewer.role, viewer.userId),
    /** Teammates' active tasks changing the same files. */
    overlaps: (await overlapsFor(taskId).catch(() => [])).map((o) => ({ ...o, key: `${ws.taskPrefix}-${o.number}` })),
    /** Agents waiting on the team (Request and Allow modes). */
    approvals: await pendingApprovals(taskId),
    /** The Hive chat: what this task's agents say to each other. */
    hiveChat: (await db.select().from(t.hiveMessages).where(eq(t.hiveMessages.taskId, taskId)).orderBy(desc(t.hiveMessages.createdAt)).limit(100)).reverse(),
  };
}
export type TaskState = NonNullable<Awaited<ReturnType<typeof taskState>>>;

export async function activeRun(taskId: string) {
  const [r] = await db.select().from(t.agentRuns)
    .where(and(eq(t.agentRuns.taskId, taskId), inArray(t.agentRuns.status, ["queued", "running"]))).limit(1);
  return r ?? null;
}
