import { and, desc, eq } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import type { Answer, PlanQuestion } from "@/db/schema";
import { activeRun } from "./queries";
import { queueRun } from "./tasks";

const LETTERS = "ABCD";
export const letterOf = (q: PlanQuestion, value: string) => {
  const i = q.options.findIndex((o) => o.label === value);
  return i >= 0 ? LETTERS[i] : undefined;
};

/** The latest planner questions on a task that still have open answers. */
export async function openQuestions(taskId: string) {
  const [m] = await db.select().from(t.messages)
    .where(and(eq(t.messages.taskId, taskId), eq(t.messages.author, "agent")))
    .orderBy(desc(t.messages.createdAt)).limit(20)
    .then((rows) => rows.filter((r) => r.meta?.questions?.length && !r.meta.answered));
  return m ?? null;
}

/**
 * Parse replies like "Q2: B", "Q1 A, Q3 C" or "go with A" (when one question is open)
 * into answers. Returns {} when the text answers nothing.
 */
export function parseReply(text: string, qs: PlanQuestion[], answers: Record<string, Answer>) {
  const out: Record<string, { value: string; letter: string }> = {};
  const pick = (q: PlanQuestion | undefined, l: string) => {
    const i = LETTERS.indexOf(l.toUpperCase());
    if (q && q.options[i]) out[q.id] = { value: q.options[i].label, letter: LETTERS[i] };
  };
  for (const m of text.matchAll(/\bQ(\d)\s*[:=\-–]?\s*(?:go with\s+|option\s+)?([A-D])\b/gi)) pick(qs.find((q) => q.tag === `Q${m[1]}`), m[2]);
  if (!Object.keys(out).length) {
    const open = qs.filter((q) => !answers[q.id]);
    const m = text.match(/\b(?:go with|pick|choose|option)\s+([A-D])\b/i);
    if (m && open.length === 1) pick(open[0], m[1]);
  }
  return out;
}

/**
 * Record answers to a questions message. When every question has an answer, post a summary
 * the planner can read and start the planning run.
 */
export async function recordAnswers(taskId: string, messageId: string, picked: Record<string, { value: string; letter?: string }>,
  user: { id: string; name: string }, opts: { fillRest?: boolean } = {}) {
  const [m] = await db.select().from(t.messages).where(and(eq(t.messages.id, messageId), eq(t.messages.taskId, taskId)));
  const qs = m?.meta?.questions;
  if (!m || !qs?.length || m.meta?.answered) return { complete: false, recorded: 0 };
  const answers = { ...(m.meta?.answers ?? {}) };
  const at = new Date().toISOString();
  let recorded = 0;
  for (const q of qs) {
    const p = picked[q.id];
    if (p?.value?.trim()) { answers[q.id] = { value: p.value.trim().slice(0, 500), letter: p.letter ?? letterOf(q, p.value), by: user.id, byName: user.name, at }; recorded++; }
  }
  if (opts.fillRest) {
    for (const q of qs) {
      if (answers[q.id]) continue;
      const rec = q.options.find((o) => o.recommended) ?? q.options[0];
      if (rec) answers[q.id] = { value: rec.label, letter: letterOf(q, rec.label), by: "default", byName: "Recommended default", at };
    }
  }
  const complete = qs.every((q) => answers[q.id]);
  await db.update(t.messages).set({ meta: { ...m.meta, answers, answered: complete } }).where(eq(t.messages.id, m.id));
  if (complete) {
    const lines = qs.map((q) => `${q.tag ?? ""} ${q.title}: ${answers[q.id].letter ? `${answers[q.id].letter} · ` : ""}${answers[q.id].value} (${answers[q.id].byName})`.trim());
    await db.insert(t.messages).values({ taskId, author: "system", body: `Decisions:\n${lines.join("\n")}` });
    const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, taskId));
    const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
    if (!(await activeRun(taskId))) await queueRun(taskId, "plan", task.model ?? ws.defaultModel);
  }
  await notifyTask(taskId, "message");
  return { complete, recorded };
}
