/**
 * Plans on the hosted service. Self-hosted and laptop-worker deployments have no limits.
 * Limits are agent runs a workspace can start per UTC day (plan, build, review, QA, Ask, investigation…).
 */
import { pool } from "@/db";

export const PLANS = {
  free: { label: "Free", runsPerDay: Number(process.env.FREE_RUNS_PER_DAY ?? 40), price: "Free" },
  pro: { label: "Pro", runsPerDay: Number(process.env.PRO_RUNS_PER_DAY ?? 1000), price: process.env.PRO_PRICE_LABEL ?? "Paid monthly" },
} as const;
export type Plan = keyof typeof PLANS;

/** Limits apply on the hosted service (Vercel), or anywhere LIMITS=1 is set. */
export const limitsOn = () => process.env.LIMITS === "1" || (!!process.env.VERCEL && process.env.LIMITS !== "0" && !process.env.EVENT_NAME?.trim());
// At an event (EVENT_NAME set), teams aren't held to the daily run limit: the per-team credit cap bounds spend instead.

export const planOf = (p: string | null | undefined): Plan => (p === "pro" ? "pro" : "free");

/** Agent runs started today (UTC) across the workspace. */
export async function runsToday(workspaceId: string) {
  const { rows } = await pool.query(`
    select count(*)::int as n from agent_runs r join tasks k on k.id = r.task_id
    where k.workspace_id = $1 and r.started_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc' and r.attempts <= 1`, [workspaceId]);
  return rows[0].n as number;
}

/** Throws when the workspace has used its daily runs. */
export async function checkRunLimit(workspaceId: string, plan: string | null | undefined) {
  if (!limitsOn()) return;
  const p = PLANS[planOf(plan)];
  const used = await runsToday(workspaceId);
  if (used > p.runsPerDay) {
    throw new Error(`This workspace has used today's ${p.runsPerDay} agent runs on the ${p.label} plan. It resets at midnight UTC${planOf(plan) === "free" ? ", or an admin can upgrade in Settings → Billing" : ""}.`);
  }
}

export const stripeOn = () => !!(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_PRICE_PRO);
