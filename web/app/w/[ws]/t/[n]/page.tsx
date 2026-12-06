import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { taskState } from "@/lib/queries";
import { touchAndList } from "@/lib/presence";
import { TaskView } from "./task-view";

export default async function TaskPage({ params }: { params: Promise<{ ws: string; n: string }> }) {
  const { ws: slug, n } = await params;
  const { ws, role, user } = await requireMember(slug);
  const [row] = await db.select({ id: t.tasks.id }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.number, Number(n) || -1)));
  if (!row) notFound();
  const s = await taskState(row.id, { userId: user.id, role });
  const viewers = await touchAndList(row.id, user);
  return <TaskView initial={JSON.parse(JSON.stringify({ ...s, role, viewers }))} me={user.id} />;
}
