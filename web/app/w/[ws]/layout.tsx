import { and, eq, gte, ne, count } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import { db, t } from "@/db";
import { requireMember, HttpError } from "@/lib/authz";
import { Sidebar } from "./sidebar";
import { EVENT_NAME } from "@/lib/event";
import { inboxItems } from "@/lib/inbox";
import { kick } from "@/lib/runner";
import { Suspense } from "react";
import { ActionError } from "@/components/action-error";

export const maxDuration = 300;

export default async function WorkspaceLayout({ children, params }: { children: React.ReactNode; params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  let ctx;
  try { ctx = await requireMember(slug); } catch (e) {
    if (e instanceof HttpError && e.status === 401) redirect("/login");
    notFound();
  }
  const { ws, user, role, discipline } = ctx;
  kick();
  const weekAgo = new Date(Date.now() - 7 * 864e5);
  const [[{ n: weekTasks }], inboxList, spaces, [{ n: support }]] = await Promise.all([
    db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), gte(t.tasks.createdAt, weekAgo), eq(t.tasks.kind, "change"))),
    inboxItems(ws.id, role, discipline),
    db.select({ slug: t.workspaces.slug, name: t.workspaces.name, avatar: t.workspaces.avatar }).from(t.members)
      .innerJoin(t.workspaces, eq(t.members.workspaceId, t.workspaces.id)).where(and(eq(t.members.userId, user.id), eq(t.workspaces.archived, false))),
    db.select({ n: count() }).from(t.tickets).where(and(eq(t.tickets.workspaceId, ws.id), eq(t.tickets.status, "new"))),
  ]);

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar lean={!!EVENT_NAME} ws={{ slug: ws.slug, name: ws.name, avatar: ws.avatar }} user={{ name: user.name ?? user.email ?? "You" }} role={role}
        weekTasks={weekTasks} inbox={inboxList.length} support={support} spaces={spaces} />
      <main className="flex-1 min-w-0 overflow-y-auto scroll-thin"><Suspense fallback={null}><ActionError /></Suspense>
        {ws.archived && <div className="border-b border-warn/30 bg-warn/10 px-4 md:px-6 py-2 text-[13px]">This workspace is archived and hidden from everyone&apos;s list. The owner can bring it back in Settings → General.</div>}
        {children}</main>
    </div>
  );
}
