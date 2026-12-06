import { and, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { db, t } from "@/db";

export type Role = "builder" | "approver" | "admin";
const rank: Record<Role, number> = { builder: 1, approver: 2, admin: 3 };
export const atLeast = (r: Role, min: Role) => rank[r] >= rank[min];

export class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

export async function requireUser() {
  const s = await auth();
  if (!s?.user?.id) throw new HttpError(401, "Sign in first");
  const [u] = await db.select().from(t.users).where(eq(t.users.id, s.user.id));
  if (!u) throw new HttpError(401, "Sign in first");
  return u;
}

/** Page variant: redirects instead of throwing. */
export async function pageUser() {
  try { return await requireUser(); } catch { redirect("/login"); }
}

export async function requireMember(workspaceSlugOrId: string, min: Role = "builder") {
  const user = await requireUser();
  const isUuid = /^[0-9a-f-]{36}$/.test(workspaceSlugOrId);
  const [ws] = await db.select().from(t.workspaces)
    .where(isUuid ? eq(t.workspaces.id, workspaceSlugOrId) : eq(t.workspaces.slug, workspaceSlugOrId));
  if (!ws) throw new HttpError(404, "Workspace not found");
  const [m] = await db.select().from(t.members)
    .where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, user.id)));
  if (!m) throw new HttpError(404, "Workspace not found");
  if (!atLeast(m.role, min)) throw new HttpError(403, `Needs ${min} role`);
  return { user, ws, role: m.role as Role, discipline: m.discipline };
}

export async function requireTaskAccess(taskId: string, min: Role = "builder") {
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, taskId));
  if (!task) throw new HttpError(404, "Task not found");
  const ctx = await requireMember(task.workspaceId, min);
  return { ...ctx, task };
}

/** Wrap a route handler: maps HttpError to JSON responses. */
export function route<A extends unknown[]>(fn: (...a: A) => Promise<Response>) {
  return async (...a: A) => {
    try { return await fn(...a); } catch (e) {
      if (e instanceof HttpError) return Response.json({ error: e.message }, { status: e.status });
      console.error(e);
      return Response.json({ error: (e as Error).message ?? "Server error" }, { status: 500 });
    }
  };
}
