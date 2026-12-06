import { and, eq, inArray, sql } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import { queueRun } from "./tasks";
import type { Finding } from "@/db/schema";

/** Findings worth sending back to the builder: everything but low. */
export const actionable = (findings: Finding[]) => findings.filter((f) => f.severity !== "low");

/** The message the builder gets: one line per finding, with where to look. */
export function followUpText(findings: Finding[]) {
  const items = actionable(findings);
  if (!items.length) return "";
  return `The review agent found ${items.length} thing${items.length === 1 ? "" : "s"} to fix before this can merge:\n`
    + items.map((f) => `- [${f.severity}] ${f.title}${f.file ? ` (${f.file})` : ""}${f.detail ? `: ${f.detail}` : ""}`).join("\n")
    + "\n\nFix these, keep the existing tests passing, and add a test where one is missing.";
}

/** How many follow-ups were sent automatically on this task. Caps the build → review → follow-up loop. */
async function autoCount(taskId: string) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(t.messages)
    .where(and(eq(t.messages.taskId, taskId), sql`${t.messages.meta}->'reviewFollowUp'->>'auto' = 'true'`));
  return r?.n ?? 0;
}
export const AUTO_LIMIT = 2;

/** Post the follow-up as the person and start a build run that picks it up. */
export async function sendFollowUp(o: { taskId: string; reviewId: string; userId: string | null; body: string; model: string; auto: boolean }) {
  if (o.auto && (await autoCount(o.taskId)) >= AUTO_LIMIT) return false;
  // One follow-up per review: a second click or a re-sent automation does nothing.
  const [dup] = await db.select({ id: t.messages.id }).from(t.messages)
    .where(and(eq(t.messages.taskId, o.taskId), sql`${t.messages.meta}->'reviewFollowUp'->>'reviewId' = ${o.reviewId}`));
  if (dup) return false;
  await db.insert(t.messages).values({ taskId: o.taskId, author: o.userId ? "user" : "agent", userId: o.userId, body: o.body,
    meta: { reviewFollowUp: { reviewId: o.reviewId, auto: o.auto } } });
  await notifyTask(o.taskId, "message");
  // Runs on a task go one at a time, so this build starts after any review or QA still in the queue.
  const [building] = await db.select({ id: t.agentRuns.id }).from(t.agentRuns)
    .where(and(eq(t.agentRuns.taskId, o.taskId), eq(t.agentRuns.kind, "build"), inArray(t.agentRuns.status, ["queued", "running"])));
  if (!building) await queueRun(o.taskId, "build", o.model);
  return true;
}
