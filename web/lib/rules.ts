import { and, desc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import type { Finding, Rules, Severity } from "@/db/schema";

export const SEVERITIES: Severity[] = ["critical", "high", "medium", "low"];
export const DEFAULT_GATE: NonNullable<Rules["reviewGate"]> = { roles: [], people: [], block: ["critical", "high"], freshPerBuild: true, skill: null };

/** Whether this person must request a PR (an approver outside the rule opens it) rather than open one. */
export function mustRequestPr(rules: Rules | null | undefined, role: "builder" | "approver" | "admin", userId: string) {
  return ((rules?.prApproval ?? []).includes(role) && role === "builder") || (rules?.prApprovalPeople ?? []).includes(userId);
}

export type Gate = {
  applies: boolean;
  locked: boolean;
  reason: string | null;
  review: { id: string; score: number; findings: Finding[]; skill: string | null; createdAt: Date; stale: boolean } | null;
  blocking: Finding[];
  rule: NonNullable<Rules["reviewGate"]> | null;
};

/**
 * Whether Merge is locked for this person on this task.
 * The rule applies by role; it passes when the latest review (on the latest build, if required)
 * has no findings at a blocking severity.
 */
export async function mergeGate(task: { id: string; workspaceId: string }, role: "builder" | "approver" | "admin", userId?: string): Promise<Gate> {
  const [ws] = await db.select({ rules: t.workspaces.rules }).from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  const rule = ws?.rules?.reviewGate ?? null;
  const [review] = await db.select().from(t.reviews).where(eq(t.reviews.taskId, task.id)).orderBy(desc(t.reviews.createdAt)).limit(1);
  const [build] = await db.select({ id: t.agentRuns.id }).from(t.agentRuns)
    .where(and(eq(t.agentRuns.taskId, task.id), eq(t.agentRuns.kind, "build"), eq(t.agentRuns.status, "done")))
    .orderBy(desc(t.agentRuns.createdAt)).limit(1);
  const stale = !!review && !!build && review.buildRunId !== build.id;
  const out: Gate = {
    applies: !!rule && (rule.roles.includes(role) || (!!userId && (rule.people ?? []).includes(userId))), locked: false, reason: null, blocking: [], rule,
    review: review ? { id: review.id, score: review.score, findings: review.findings, skill: review.skill, createdAt: review.createdAt, stale } : null,
  };
  if (!rule) return out;
  out.blocking = review ? review.findings.filter((f) => rule.block.includes(f.severity)) : [];
  if (!out.applies) return out;
  if (!review) out.reason = "The review agent hasn't reviewed this build yet.";
  else if (rule.freshPerBuild && stale) out.reason = "The last review is for an older build. Run the review again.";
  else if (rule.skill && review.skill !== rule.skill) out.reason = `This workspace requires a review by /${rule.skill}. Run the review again.`;
  else if (out.blocking.length) out.reason = `${out.blocking.length} ${out.blocking.length === 1 ? "finding blocks" : "findings block"} merging (${[...new Set(out.blocking.map((f) => f.severity))].join(", ")}).`;
  out.locked = !!out.reason;
  return out;
}
