import { and, eq, lte, sql } from "drizzle-orm";
import { db, t } from "@/db";
import { createTask } from "./tasks";

export type Automation = typeof t.automations.$inferSelect;

import { EVENTS, TEMPLATES, type EventId } from "./automations-meta";
export { EVENTS, TEMPLATES, type EventId };

/** The next time a scheduled automation fires after `from`, in its own time zone. */
export function nextRun(a: Pick<Automation, "every" | "atHour" | "weekday" | "tzOffset">, from = new Date()): Date | null {
  if (!a.every) return null;
  const off = a.tzOffset * 60_000;
  if (a.every === "hour") {
    const n = new Date(from); n.setUTCMinutes(0, 0, 0); n.setUTCHours(n.getUTCHours() + 1); return n;
  }
  // Work in "local" time by shifting, then shift back.
  const local = new Date(+from + off);
  const c = new Date(local); c.setUTCHours(a.atHour ?? 9, 0, 0, 0);
  for (let i = 0; i < 8; i++) {
    const ok = +c > +local && (a.every === "day" || (a.every === "weekday" && c.getUTCDay() % 6 !== 0) || (a.every === "week" && c.getUTCDay() === (a.weekday ?? 1)));
    if (ok) return new Date(+c - off);
    c.setUTCDate(c.getUTCDate() + 1);
  }
  return null;
}

export function describe(a: Pick<Automation, "trigger" | "every" | "atHour" | "weekday" | "event" | "tzOffset">) {
  if (a.trigger === "event") return `When ${EVENTS.find((e) => e.id === a.event)?.label.replace(/^A |^An /, (m) => m.toLowerCase()) ?? a.event}`;
  const h = a.atHour ?? 9;
  const time = `${((h + 11) % 12) + 1}${h < 12 ? "am" : "pm"}`;
  const tz = a.tzOffset ? ` UTC${a.tzOffset > 0 ? "+" : "−"}${Math.abs(a.tzOffset / 60)}` : " UTC";
  return { hour: "Every hour", day: `Every day at ${time}${tz}`, weekday: `Weekdays at ${time}${tz}`,
    week: `Every ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][a.weekday ?? 1]} at ${time}${tz}` }[a.every ?? "day"] ?? "On a schedule";
}

/** Start one automation run: a task (or plan) that agents pick up like any other. */
export async function runAutomation(a: Automation, context?: { title: string; body: string }) {
  const { task, key } = await createTask({
    workspaceId: a.workspaceId,
    title: context ? `${a.name}: ${context.title}`.slice(0, 200) : a.name,
    description: context ? `${a.prompt}\n\nTriggered by: ${context.title}\n${context.body}`.slice(0, 8000) : a.prompt,
    labels: ["automation", a.mode === "task" ? "auto-build" : "plan"],
    source: "automation", sourceRef: a.id, createdBy: a.createdBy, actorLabel: `Automation · ${a.name}`,
  });
  await db.update(t.automations).set({ lastRunAt: new Date(), runCount: sql`${t.automations.runCount} + 1` }).where(eq(t.automations.id, a.id));
  return { task, key };
}

/**
 * Fire event automations. A task an automation created never re-triggers the same automation,
 * so "changelog after merge" can't loop on its own changelog PR.
 */
export async function fireEvent(workspaceId: string, event: EventId, context: { title: string; body: string; sourceRef?: string | null }) {
  const list = await db.select().from(t.automations).where(and(eq(t.automations.workspaceId, workspaceId),
    eq(t.automations.enabled, true), eq(t.automations.trigger, "event"), eq(t.automations.event, event)));
  const started: Awaited<ReturnType<typeof runAutomation>>[] = [];
  for (const a of list) {
    if (context.sourceRef === a.id) continue;
    const r = await runAutomation(a, context).catch((e) => { console.error(`automation ${a.id} failed`, e); return null; });
    if (r) started.push(r);
  }
  return started;
}

/** Claim and fire every scheduled automation that is due. Safe to call from several workers. */
export async function tickSchedules(now = new Date()) {
  const due = await db.select().from(t.automations).where(and(eq(t.automations.enabled, true),
    eq(t.automations.trigger, "schedule"), lte(t.automations.nextRunAt, now)));
  for (const a of due) {
    // Claim by moving nextRunAt forward; only one worker wins the update.
    const [won] = await db.update(t.automations).set({ nextRunAt: nextRun(a, now) })
      .where(and(eq(t.automations.id, a.id), eq(t.automations.nextRunAt, a.nextRunAt!))).returning({ id: t.automations.id });
    if (won) await runAutomation(a).catch((e) => console.error(`automation ${a.id} failed`, e));
  }
}
