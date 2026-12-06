import { and, desc, eq, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { atLeast, type Role } from "@/lib/authz";

export type InboxItem = { key: string; taskId: string; number: number; title: string; why: string; tone: string; at: Date };

/** What needs a human right now: questions, plans to review, builds to ship, PRs to merge, failures. */
export async function inboxItems(workspaceId: string, role: Role, discipline?: string): Promise<InboxItem[]> {
  const tasks = await db.select().from(t.tasks)
    .where(and(eq(t.tasks.workspaceId, workspaceId), inArray(t.tasks.status, ["planning", "in_progress", "in_review"])))
    .orderBy(desc(t.tasks.updatedAt));
  const ids = tasks.map((x) => x.id);
  if (!ids.length) return [];
  const [runs, plans, msgs] = await Promise.all([
    db.select().from(t.agentRuns).where(inArray(t.agentRuns.taskId, ids)).orderBy(desc(t.agentRuns.createdAt)),
    db.select().from(t.plans).where(inArray(t.plans.taskId, ids)),
    db.select({ taskId: t.messages.taskId, meta: t.messages.meta, id: t.messages.id }).from(t.messages).where(inArray(t.messages.taskId, ids)),
  ]);
  const out: InboxItem[] = [];
  for (const task of tasks) {
    if (task.kind !== "change" && task.kind !== "setup") continue;
    const last = runs.find((r) => r.taskId === task.id);
    if (last?.status === "queued" || last?.status === "running") continue;
    const base = { taskId: task.id, number: task.number, title: task.title, at: task.updatedAt };
    const q = msgs.find((m) => m.taskId === task.id && m.meta?.questions && !m.meta.answered);
    const mine = q && discipline ? q.meta!.questions!.filter((x) => (x.area ?? "product") === discipline && !q.meta!.answers?.[x.id]).length : 0;
    if (q && (!discipline || mine)) out.push({ ...base, key: `q:${q.id}`, why: discipline ? `${mine} planner question${mine === 1 ? "" : "s"} for you` : "The planner has questions", tone: "var(--accent)" });
    else if (q) continue; // Questions for other disciplines: their inbox, not yours.
    else if (last?.status === "failed") out.push({ ...base, key: `f:${last.id}`, why: `The ${last.kind} run failed`, tone: "var(--danger)" });
    else if (task.status === "planning" && plans.some((p) => p.taskId === task.id && !p.approved)) {
      const v = Math.max(...plans.filter((p) => p.taskId === task.id).map((p) => p.version));
      out.push({ ...base, key: `p:${task.id}:${v}`, why: "Plan ready for review", tone: "var(--warn)" });
    } else if (task.status === "in_review" && task.prRequestedBy && !task.prUrl && atLeast(role, "approver")) {
      out.push({ ...base, key: `r:${task.id}`, why: "A pull request was requested", tone: "var(--accent)" });
    } else if (task.status === "in_review" && task.prState === "open" && atLeast(role, "approver")) {
      out.push({ ...base, key: `m:${task.id}:${task.prNumber}`, why: "Pull request waiting for your approval", tone: "#a78bfa" });
    } else if (task.status === "in_review" && !task.prUrl && last?.status === "done") {
      out.push({ ...base, key: `b:${last.id}`, why: `Built${task.readinessScore != null ? `, readiness ${task.readinessScore}/100` : ""}. Check the preview, then open a PR`, tone: "var(--ok)" });
    }
  }
  return out;
}
