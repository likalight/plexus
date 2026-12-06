import { and, eq, gt, ne } from "drizzle-orm";
import { db, t } from "@/db";

/** Record that a user is looking at a task; return the others seen in the last 15 seconds. */
export async function touchAndList(taskId: string, user: { id: string; name: string | null; email: string | null }) {
  const name = user.name ?? user.email ?? "Someone";
  await db.insert(t.taskViewers).values({ taskId, userId: user.id, name, seenAt: new Date() })
    .onConflictDoUpdate({ target: [t.taskViewers.taskId, t.taskViewers.userId], set: { seenAt: new Date(), name } });
  const rows = await db.select({ userId: t.taskViewers.userId, name: t.taskViewers.name }).from(t.taskViewers)
    .where(and(eq(t.taskViewers.taskId, taskId), ne(t.taskViewers.userId, user.id), gt(t.taskViewers.seenAt, new Date(Date.now() - 15_000))));
  return rows;
}
