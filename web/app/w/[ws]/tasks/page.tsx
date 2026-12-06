import { desc, eq } from "drizzle-orm";
import { workspaceModels } from "@/lib/workspace-models";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { taskState, userNames } from "@/lib/queries";
import { touchAndList } from "@/lib/presence";
import { Board } from "./board";
import { Console } from "./console";

export default async function Tasks({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ new?: string; view?: string; t?: string }> }) {
  const { ws: slug } = await params;
  const { new: draft, view: rawView, t: openN } = await searchParams;
  const view = rawView === "list" || rawView === "console" ? rawView : "board";
  const { ws, role, user } = await requireMember(slug);
  const rows = (await db.select().from(t.tasks).where(eq(t.tasks.workspaceId, ws.id)).orderBy(desc(t.tasks.updatedAt))).filter((r) => (r.kind === "change" || r.kind === "setup") && !r.archived);
  const running = await db.select({ taskId: t.agentRuns.taskId, kind: t.agentRuns.kind }).from(t.agentRuns)
    .where(eq(t.agentRuns.status, "running"));
  const names = await userNames(rows.map((r) => r.createdBy));
  const tasks = rows.map((r) => ({
    id: r.id, number: r.number, key: `${ws.taskPrefix}-${r.number}`, title: r.title, status: r.status, priority: r.priority,
    labels: r.labels, kind: r.kind, source: r.source, updatedAt: r.updatedAt.toISOString(), prState: r.prState,
    readiness: r.readinessScore, by: r.createdBy ? names.get(r.createdBy) ?? null : null,
    running: running.find((x) => x.taskId === r.id)?.kind ?? null,
    size: r.size, projectId: r.projectId,
  }));
  const projects = await db.select({ id: t.projects.id, name: t.projects.name, color: t.projects.color }).from(t.projects).where(eq(t.projects.workspaceId, ws.id));
  const [me] = await db.select({ prefs: t.users.prefs }).from(t.users).where(eq(t.users.id, user.id));
  if (view === "console") {
    const open = rows.find((r) => r.number === Number(openN)) ?? null;
    const state = open ? await taskState(open.id, { userId: user.id, role }) : null;
    const viewers = open ? await touchAndList(open.id, user) : [];
    return <Console ws={slug} tasks={tasks} me={user.id} open={state ? JSON.parse(JSON.stringify({ ...state, role, viewers })) : null} />;
  }
  return <Board ws={slug} tasks={tasks} defaultModel={ws.defaultModel} draft={draft} view={view} choices={await workspaceModels(ws.id)} projects={projects} prefs={me?.prefs ?? {}} />;
}
