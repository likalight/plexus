import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import { requireTaskAccess, route } from "@/lib/authz";
import { activeRun } from "@/lib/queries";
import { queueRun } from "@/lib/tasks";
import { openQuestions, parseReply, recordAnswers } from "@/lib/answers";

const Body = z.object({ body: z.string().trim().min(1).max(8000), answersFor: z.string().uuid().optional() });

/**
 * A teammate's message. If an agent is running it steers that run live.
 * Otherwise it starts the next run: revise the plan, iterate the build, or redo setup.
 */
export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user, task, ws } = await requireTaskAccess(id, "builder");
  const { body, answersFor } = Body.parse(await req.json());
  if (answersFor) {
    const [q] = await db.select().from(t.messages).where(and(eq(t.messages.id, answersFor), eq(t.messages.taskId, id)));
    if (q?.meta?.questions) await db.update(t.messages).set({ meta: { ...q.meta, answered: true } }).where(eq(t.messages.id, q.id));
  }
  await db.insert(t.messages).values({ taskId: id, author: "user", userId: user.id, body });
  await notifyTask(id, "message");

  // Replies like "Q2: B" or "go with A" answer the planner's open questions.
  const open = answersFor ? null : await openQuestions(id);
  if (open) {
    const picked = parseReply(body, open.meta!.questions!, open.meta!.answers ?? {});
    const r = Object.keys(picked).length
      ? await recordAnswers(id, open.id, picked, { id: user.id, name: user.name ?? user.email ?? "Teammate" })
      : { complete: false, recorded: 0 };
    // While questions are open, comments are discussion; planning starts once every answer is in.
    return Response.json({ ok: true, steering: false, started: r.complete ? "plan" : null, answered: r.recorded });
  }

  const running = await activeRun(id);
  let started: string | null = null;
  if (!running) {
    const model = task.model ?? ws.defaultModel;
    if (task.kind === "setup") started = "setup";
    else if (task.kind === "ask") started = "ask";
    else if (task.status === "planning") started = "plan";
    else if (task.status === "in_progress" || task.status === "in_review") started = "build";
    if (started) await queueRun(id, started as "plan" | "build" | "setup" | "ask", model);
  }
  return Response.json({ ok: true, steering: !!running, started });
});
