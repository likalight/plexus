/**
 * Shared awareness: every agent and every teammate can see what the rest of the team's agents are working on,
 * and Plexus warns before two tasks change the same files. Tasks still build in their own sandboxes;
 * this is what keeps parallel work from colliding at merge time.
 */
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db, t } from "@/db";

const ACTIVE = ["planning", "in_progress", "in_review"] as const;

export type Overlap = { taskId: string; number: number; title: string; owner: string; status: string; files: string[] };

const norm = (p: string) => p.trim().replace(/^\.\//, "").replace(/^\/+/, "");

/** Record files a task's agents wrote or changed. */
export async function addTouched(taskId: string, paths: string[]) {
  const add = [...new Set(paths.map(norm).filter(Boolean))];
  if (!add.length) return;
  await db.update(t.tasks)
    .set({ touchedFiles: sql`(select coalesce(jsonb_agg(distinct v), '[]'::jsonb) from jsonb_array_elements_text(${t.tasks.touchedFiles} || ${JSON.stringify(add)}::jsonb) as v)` })
    .where(eq(t.tasks.id, taskId));
}

/** Files the latest plan says it will touch. */
async function plannedFiles(taskIds: string[]) {
  if (!taskIds.length) return new Map<string, string[]>();
  const rows = await db.select({ taskId: t.plans.taskId, version: t.plans.version, brief: t.plans.brief })
    .from(t.plans).where(inArray(t.plans.taskId, taskIds)).orderBy(desc(t.plans.version));
  const out = new Map<string, string[]>();
  for (const r of rows) if (!out.has(r.taskId)) out.set(r.taskId, (r.brief?.grounding ?? []).map((g) => norm(g.path)));
  return out;
}

/** Everything the team has in flight in this workspace, with the files each task is touching or plans to touch. */
export async function teamWork(workspaceId: string, opts: { exclude?: string; repoId?: string | null } = {}) {
  const rows = await db.select({ task: t.tasks, owner: t.users.name, ownerEmail: t.users.email })
    .from(t.tasks).leftJoin(t.users, eq(t.tasks.createdBy, t.users.id))
    .where(and(
      eq(t.tasks.workspaceId, workspaceId), eq(t.tasks.kind, "change"), eq(t.tasks.archived, false),
      inArray(t.tasks.status, [...ACTIVE]),
      ...(opts.exclude ? [ne(t.tasks.id, opts.exclude)] : []),
      ...(opts.repoId ? [eq(t.tasks.repoId, opts.repoId)] : []),
    ));
  const planned = await plannedFiles(rows.map((r) => r.task.id));
  return rows.map(({ task, owner, ownerEmail }) => ({
    taskId: task.id, number: task.number, title: task.title, status: task.status, repoId: task.repoId, mode: task.agentMode,
    owner: owner ?? ownerEmail ?? "A teammate",
    touched: task.touchedFiles ?? [],
    planned: planned.get(task.id) ?? [],
  }));
}

/** Other active tasks that touch (or plan to touch) any of the same files as this one. */
export async function overlapsFor(taskId: string): Promise<Overlap[]> {
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, taskId));
  if (!task || task.kind !== "change" || !ACTIVE.includes(task.status as (typeof ACTIVE)[number])) return [];
  const mine = new Set([...(task.touchedFiles ?? []), ...((await plannedFiles([task.id])).get(task.id) ?? [])]);
  if (!mine.size) return [];
  const others = await teamWork(task.workspaceId, { exclude: task.id, repoId: task.repoId });
  return others
    .map((o) => ({ ...o, files: [...new Set([...o.touched, ...o.planned])].filter((f) => mine.has(f)) }))
    .filter((o) => o.files.length)
    .map(({ taskId: id, number, title, owner, status, files }) => ({ taskId: id, number, title, owner, status, files }));
}

/** Who else is changing this file right now (for a warning the moment an agent edits it). */
export async function othersOnFile(task: { id: string; workspaceId: string; repoId: string | null }, path: string) {
  const p = norm(path);
  return (await teamWork(task.workspaceId, { exclude: task.id, repoId: task.repoId }))
    .filter((o) => o.touched.includes(p) || o.planned.includes(p));
}

/**
 * What the planner and builder are told about teammates' agents, so they avoid collisions:
 * don't redo someone else's work, and keep away from files another task is changing unless the change needs them.
 */
export async function teammatesNote(task: { id: string; workspaceId: string; repoId: string | null }, prefix: string) {
  const others = await teamWork(task.workspaceId, { exclude: task.id, repoId: task.repoId });
  if (!others.length) return "";
  const lines = others.slice(0, 12).map((o) => {
    const files = [...new Set([...o.touched, ...o.planned])].slice(0, 12);
    return `- ${prefix}-${o.number} "${o.title}" (${o.owner}, ${o.status.replace("_", " ")})${files.length ? `: ${files.join(", ")}` : ""}`;
  });
  return `\n\nYour teammates' agents are working on these tasks in parallel, each on its own branch:\n${lines.join("\n")}\n` +
    `Don't duplicate their work. Avoid changing the files listed above unless this task truly needs to; if it does, keep the change small and say in your summary which teammate's task it overlaps with.`;
}
