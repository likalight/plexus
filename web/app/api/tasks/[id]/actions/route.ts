import { z } from "zod";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import { HttpError, requireTaskAccess, route, atLeast } from "@/lib/authz";
import { activeRun } from "@/lib/queries";
import { createTask, personalModel, queueRun } from "@/lib/tasks";
import { isCliModel } from "@/lib/engines";
import { MODE_INFO, decide } from "@/lib/approvals";
import { normalizeHive } from "@/lib/hive";
import { mustRequestPr, mergeGate } from "@/lib/rules";
import { onTaskMerged } from "@/lib/support";
import { fireEvent } from "@/lib/automations";
import { audit } from "@/lib/audit";
import { changeWord, hostLabel, mergeChange, missingTokenHint, openChange, repoToken, authUrl, remoteFor } from "@/lib/githost";
import { sendFollowUp } from "@/lib/followups";
import * as sbx from "@/lib/sandbox";
import { repoCfg } from "@/worker/agent";

export const maxDuration = 300;

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve_plan"), variant: z.number().int().min(0).nullable().optional() }),
  z.object({ action: z.literal("replan") }),
  z.object({ action: z.literal("rebuild") }),
  z.object({ action: z.literal("rereview") }),
  z.object({ action: z.literal("follow_up"), reviewId: z.string().uuid(), body: z.string().trim().min(3).max(8000) }),
  z.object({ action: z.literal("accept_local") }),
  z.object({ action: z.literal("create_task_from_plan") }),
  z.object({ action: z.literal("rerun_setup") }),
  z.object({ action: z.literal("restart_preview") }),
  z.object({ action: z.literal("rebuild_snapshot") }),
  z.object({ action: z.literal("archive"), archived: z.boolean() }),
  z.object({ action: z.literal("open_pr") }),
  z.object({ action: z.literal("merge") }),
  z.object({ action: z.literal("revert") }),
  z.object({ action: z.literal("cancel_run") }),
  z.object({ action: z.literal("handoff"), to: z.string().min(1).max(100) }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("reopen") }),
  z.object({ action: z.literal("set"), priority: z.enum(["high", "medium", "low"]).optional(), title: z.string().min(1).max(200).optional(),
    status: z.enum(["planning", "in_progress", "in_review", "done", "cancelled"]).optional(),
    size: z.enum(["S", "M", "L", "XL"]).nullable().optional(), projectId: z.string().uuid().nullable().optional(),
    agentMode: z.enum(["plan", "request", "allow", "full"]).optional(), effort: z.enum(["low", "medium", "high"]).optional(),
    model: z.string().min(3).max(200).regex(/^[\w.-]+:[\w./:-]+$/).optional() }),
  z.object({ action: z.literal("approval"), approvalId: z.string().uuid(), approve: z.boolean() }),
  z.object({ action: z.literal("hive"), on: z.boolean(), cap: z.number().int().min(2).max(4), goal: z.string().max(2000), criteria: z.array(z.string().max(300)).max(10) }),
  z.object({ action: z.literal("create_project"), name: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional() }),
  z.object({ action: z.literal("delete") }),
]);

async function setTask(id: string, v: Partial<typeof t.tasks.$inferSelect>) {
  await db.update(t.tasks).set({ ...v, updatedAt: new Date() }).where(eq(t.tasks.id, id));
  await notifyTask(id, "task");
}
const say = async (taskId: string, body: string) => {
  await db.insert(t.messages).values({ taskId, author: "system", body });
  await notifyTask(taskId, "message");
};

export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const ctx = await requireTaskAccess(id, "builder");
  const { user, task, ws, role } = ctx;
  const b = Body.parse(await req.json());
  const model = task.model ?? ws.defaultModel;
  const actor = user.name ?? user.email ?? "someone";
  const log = (action: string, meta: Record<string, unknown> = {}) =>
    audit({ workspaceId: ws.id, actorId: user.id, actorLabel: actor, action, taskId: id, meta });
  const busy = async () => { if (await activeRun(id)) throw new HttpError(409, "An agent is still working on this task. Cancel it or wait."); };
  const [repo] = task.repoId ? await db.select().from(t.repos).where(eq(t.repos.id, task.repoId)) : [];

  switch (b.action) {
    case "approve_plan": {
      await busy();
      const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, id)).orderBy(desc(t.plans.version)).limit(1);
      if (!plan) throw new HttpError(400, "No plan yet");
      await db.update(t.plans).set({ approved: true, chosenVariant: b.variant ?? null }).where(eq(t.plans.id, plan.id));
      await setTask(id, { status: "in_progress" });
      await queueRun(id, "build", model);
      await say(id, `${actor} approved plan v${plan.version}${b.variant != null && plan.variants[b.variant] ? ` (${plan.variants[b.variant].title})` : ""}. Agents are building.`);
      await log("plan.approved", { version: plan.version, variant: b.variant ?? null });
      break;
    }
    case "replan": await busy(); await setTask(id, { status: "planning" }); await queueRun(id, "plan", model); break;
    case "rebuild": await busy(); await queueRun(id, "build", model); break;
    case "accept_local": {
      // Local demo repos have no PR: accepting the change is the "merge", under the same rules.
      if (!atLeast(role, "approver")) throw new HttpError(403, "Only approvers can accept changes.");
      if (!repo?.fullName.startsWith("local:")) throw new HttpError(400, "Use Merge for GitHub repositories");
      const gate = await mergeGate(task, role, user.id);
      if (gate.locked) throw new HttpError(409, `Locked by your workspace rules: ${gate.reason}`);
      await setTask(id, { status: "done", prState: "merged" });
      await say(id, `${actor} accepted the change.`);
      await log("task.accepted");
      await fireEvent(ws.id, "task.merged", { title: `${ws.taskPrefix}-${task.number} ${task.title}`, body: "Accepted local change.", sourceRef: task.sourceRef }).catch(() => {});
      await onTaskMerged(id).catch((e) => console.error("support loop", e));
      await resetupIfNoPreview(repo, ws.id, ws.defaultModel).catch((e) => console.error("resetup", e));
      break;
    }
    case "rereview": await busy(); await queueRun(id, "review", model); await log("review.requested"); break;
    case "follow_up": {
      // Hand the review's findings back to the builder, as a message from this person.
      const [rv] = await db.select({ id: t.reviews.id }).from(t.reviews).where(and(eq(t.reviews.id, b.reviewId), eq(t.reviews.taskId, id)));
      if (!rv) throw new HttpError(404, "Review not found");
      const sent = await sendFollowUp({ taskId: id, reviewId: rv.id, userId: user.id, body: b.body, model, auto: false });
      if (!sent) throw new HttpError(409, "These findings were already sent to the builder");
      await log("review.follow_up");
      break;
    }
    case "create_task_from_plan": {
      await busy();
      const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, id)).orderBy(desc(t.plans.version)).limit(1);
      if (!plan) throw new HttpError(400, "No plan yet");
      const decisions = await db.select({ meta: t.messages.meta }).from(t.messages).where(eq(t.messages.taskId, id));
      const answered = decisions.flatMap((m) => (m.meta?.questions ?? []).map((q) => {
        const a = m.meta?.answers?.[q.id];
        return a ? `- ${q.tag ?? ""} ${q.title}: ${a.value}` : null;
      })).filter(Boolean);
      const key = `${ws.taskPrefix}-${task.number}`;
      const { task: next, key: nextKey } = await createTask({
        workspaceId: ws.id, title: plan.brief?.title || task.title, repoId: task.repoId, model: task.model, priority: task.priority,
        description: `${task.description}\n\nFrom plan ${key} (v${plan.version}).${answered.length ? `\n\nDecisions:\n${answered.join("\n")}` : ""}`,
        createdBy: user.id, actorLabel: actor, source: "plan", sourceRef: id,
        plan: { bodyMd: plan.bodyMd, variants: plan.variants, brief: plan.brief },
      });
      await setTask(id, { status: "done" });
      await say(id, `${actor} turned this plan into ${nextKey}.`);
      await say(next.id, `Created from plan ${key}. Pick an option and approve to start building.`);
      await log("plan.converted", { to: nextKey });
      return Response.json({ ok: true, number: next.number });
    }
    case "rerun_setup":
      // Setup follows the workspace's current default model, so changing it in Settings takes effect here.
      await busy(); await setTask(id, { model: ws.defaultModel }); await queueRun(id, "setup", ws.defaultModel); break;
    case "restart_preview": {
      if (!repo || (!task.sandboxId && !task.pausedSnapshotId)) throw new HttpError(400, "No sandbox for this task yet");
      // A paused sandbox resumes from its snapshot, with the task's work restored.
      let box = task.sandboxId;
      if (task.pausedSnapshotId || !box) {
        const token = await repoToken(repo, task.createdBy);
        box = await sbx.ensureSandbox(task.id, repoCfg(repo), task.branch ?? repo.defaultBranch, token, task.sandboxId, task.pausedSnapshotId);
        await setTask(id, { sandboxId: box, pausedSnapshotId: null });
      }
      const url = await sbx.startPreview(box!, repoCfg(repo));
      await setTask(id, { previewUrl: url });
      break;
    }
    case "rebuild_snapshot": {
      if (!atLeast(role, "admin")) throw new HttpError(403, "Only admins can rebuild the snapshot");
      if (!sbx.supportsSnapshots()) throw new HttpError(400, "Snapshots need Vercel Sandbox");
      await queueRun(id, "snapshot", model);
      break;
    }
    case "open_pr": {
      await busy();
      if (!repo) throw new HttpError(400, "No repository connected");
      if (repo.fullName.startsWith("local:")) throw new HttpError(400, "This is a local demo repo, so there is no GitHub PR. Download the patch from the Review tab instead.");
      if (!task.sandboxId || !task.branch) throw new HttpError(400, "Nothing has been built yet");
      // Workspace rule: some roles (or named people) request a PR, and an approver outside the rule opens it.
      if (mustRequestPr(ws.rules, role, user.id)) {
        if (task.prRequestedBy) throw new HttpError(409, "A PR has already been requested. An approver will open it.");
        await setTask(id, { prRequestedBy: user.id });
        await say(id, `${actor} requested a pull request. An approver can open it.`);
        await log("pr.requested");
        break;
      }
      const token = await repoToken(repo, user.id);
      if (!token) throw new HttpError(400, missingTokenHint(repo.provider));
      const key = `${ws.taskPrefix}-${task.number}`;
      const author = ws.rules?.commitAs === "agent" ? null : { name: user.name ?? "Plexus user", email: user.email ?? "agent@plexus.local" };
      await sbx.commitAndPush(task.sandboxId, repoCfg(repo), task.branch, `${key}: ${task.title}`, token, author);
      const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, id)).orderBy(desc(t.plans.version)).limit(1);
      const body = [
        `**${key}** · requested by ${actor} via Plexus`,
        task.reviewNotes ? `### Agent review (readiness ${task.readinessScore ?? "?"}/100)\n${task.reviewNotes}` : "",
        plan ? `<details><summary>Plan v${plan.version}</summary>\n\n${plan.bodyMd}\n</details>` : "",
        task.previewUrl ? `Preview: ${task.previewUrl}` : "",
      ].filter(Boolean).join("\n\n");
      const pr = await openChange(repo, token, task.branch, repo.defaultBranch, `${key}: ${task.title}`, body);
      await setTask(id, { prNumber: pr.number, prUrl: pr.url, prState: "open", status: "in_review", prRequestedBy: null });
      await say(id, `${actor} opened ${changeWord(repo.provider)} #${pr.number}. An approver can merge it once ${hostLabel(repo.provider)} checks pass.`);
      await log("pr.opened", { pr: pr.number });
      break;
    }
    case "merge": {
      if (!atLeast(role, "approver")) throw new HttpError(403, "Only approvers can merge. Ask an engineer to review it.");
      if (!repo || !task.prNumber) throw new HttpError(400, "No pull request to merge");
      const gate = await mergeGate(task, role, user.id);
      if (gate.locked) throw new HttpError(409, `Merge is locked by your workspace rules: ${gate.reason}`);
      const token = await repoToken(repo, user.id);
      if (!token) throw new HttpError(400, missingTokenHint(repo.provider));
      try {
        const m = await mergeChange(repo, token, task.prNumber);
        await setTask(id, { prState: "merged", status: "done", mergeSha: m.sha });
      } catch (e) {
        throw new HttpError(409, `${hostLabel(repo.provider)} refused the merge: ${(e as Error).message}. Branch rules, reviews and CI still apply.`);
      }
      await sbx.destroy(task.sandboxId);
      await setTask(id, { sandboxId: null, previewUrl: null });
      await say(id, `${actor} merged PR #${task.prNumber}. Sandbox cleaned up.`);
      await log("pr.merged", { pr: task.prNumber });
      await fireEvent(ws.id, "task.merged", { title: `${ws.taskPrefix}-${task.number} ${task.title}`, body: `PR: ${task.prUrl}`, sourceRef: task.sourceRef }).catch(() => {});
      await onTaskMerged(id).catch((e) => console.error("support loop", e));
      await resetupIfNoPreview(repo, ws.id, ws.defaultModel).catch((e) => console.error("resetup", e));
      break;
    }
    case "revert": {
      if (!atLeast(role, "approver")) throw new HttpError(403, "Only approvers can revert.");
      if (!repo || !task.mergeSha) throw new HttpError(400, "Nothing merged to revert");
      const token = await repoToken(repo, user.id);
      if (!token) throw new HttpError(400, missingTokenHint(repo.provider));
      const key = `${ws.taskPrefix}-${task.number}`;
      const branch = `plexus/revert-${task.number}`;
      const box = await sbx.ensureSandbox(`rev-${id.slice(0, 8)}`, repoCfg(repo), branch, token);
      const r = await sbx.sh(box, `git fetch -q '${authUrl(remoteFor(repo), token)}' ${repo.defaultBranch} && git checkout -q -B ${branch} FETCH_HEAD && git revert --no-edit ${task.mergeSha}`, 120_000);
      if (r.code !== 0) { await sbx.destroy(box); throw new HttpError(409, `Revert has conflicts: ${r.out.replaceAll(token, "***").slice(-400)}`); }
      await sbx.commitAndPush(box, repoCfg(repo), branch, `Revert ${key}`, token);
      await sbx.destroy(box);
      const pr = await openChange(repo, token, branch, repo.defaultBranch, `Revert ${key}: ${task.title}`, `Reverts #${task.prNumber} (${key}).`);
      await setTask(id, { revertPrUrl: pr.url, prState: "reverted" });
      await say(id, `${actor} opened a revert ${changeWord(repo.provider)} #${pr.number}.`);
      await log("pr.reverted", { pr: pr.number });
      break;
    }
    case "cancel_run": {
      await db.update(t.agentRuns).set({ status: "cancelled", finishedAt: new Date() })
        .where(and(eq(t.agentRuns.taskId, id), inArray(t.agentRuns.status, ["queued", "running"])));
      await say(id, `${actor} stopped the agent.`);
      break;
    }
    case "close": {
      await db.update(t.agentRuns).set({ status: "cancelled" })
        .where(and(eq(t.agentRuns.taskId, id), inArray(t.agentRuns.status, ["queued", "running"])));
      await sbx.destroy(task.sandboxId);
      await setTask(id, { status: "cancelled", sandboxId: null, previewUrl: null });
      await log("task.closed");
      break;
    }
    case "reopen": await setTask(id, { status: "planning" }); break;
    case "archive": await setTask(id, { archived: b.archived }); await log(b.archived ? "task.archived" : "task.unarchived"); break;
    case "handoff": {
      // Pass the task, with its plan, messages and branch, to a teammate. Its next runs use their linked plan.
      if (task.kind !== "change") throw new HttpError(400, "Only change tasks can be handed off");
      if (task.createdBy !== user.id && !atLeast(role, "approver")) throw new HttpError(403, "Only the task's owner or an approver can hand it off");
      const [m] = await db.select({ name: t.users.name, email: t.users.email }).from(t.members)
        .innerJoin(t.users, eq(t.members.userId, t.users.id))
        .where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, b.to)));
      if (!m) throw new HttpError(400, "That person isn't in this workspace");
      const theirs = await personalModel(ws.id, b.to);
      const model = theirs ?? (task.model && isCliModel(task.model) ? ws.defaultModel : task.model);
      await setTask(id, { createdBy: b.to, model });
      const who = m.name ?? m.email ?? "a teammate";
      await say(id, `${actor} handed this task to ${who}.${theirs ? ` Its agents now run on ${who}'s linked plan.` : ""} The plan, chat, branch and preview carry over.`);
      await log("task.handed_off", { to: b.to });
      break;
    }
    case "hive": {
      // Hive settings apply from the next build: several named agents split the work and build side by side.
      if (task.kind !== "change") throw new HttpError(400, "Hive works on change tasks");
      const prev = task.hive?.criteria ?? [];
      const hive = normalizeHive({ on: b.on, cap: b.cap, goal: b.goal.trim(),
        criteria: b.criteria.map((x) => x.trim()).filter(Boolean).map((text) => prev.find((p) => p.text === text) ?? { text, met: null }) });
      await setTask(id, { hive });
      await say(id, hive.on ? `${actor} turned on Hive: up to ${hive.cap} agents${hive.goal ? `, shared goal "${hive.goal}"` : ""}${hive.criteria.length ? ` with ${hive.criteria.length} acceptance criteria` : ""}.` : `${actor} turned Hive off.`);
      await log("hive.updated", { on: hive.on, cap: hive.cap });
      break;
    }
    case "approval": {
      // Any teammate on the task can answer an agent's request.
      const a = await decide(b.approvalId, id, user.id, b.approve);
      if (!a) throw new HttpError(409, "That request was already answered");
      await log(b.approve ? "approval.approved" : "approval.denied", { summary: a.summary });
      break;
    }
    case "set": {
      const v: Partial<typeof t.tasks.$inferSelect> = {};
      if (b.priority) v.priority = b.priority;
      if (b.title) v.title = b.title;
      if (b.status) v.status = b.status;
      if (b.size !== undefined) v.size = b.size;
      if (b.agentMode) v.agentMode = b.agentMode;
      if (b.effort) v.effort = b.effort;
      if (b.model) v.model = b.model;
      if (b.agentMode || b.effort || b.model) await say(id, `${actor} set the agents to ${[b.agentMode && `${MODE_INFO[b.agentMode].label} mode`, b.effort && `${b.effort} effort`, b.model && b.model.replace(/^[\w-]+:/, "")].filter(Boolean).join(", ")}.`);
      if (b.projectId !== undefined) {
        if (b.projectId) {
          const [p] = await db.select({ id: t.projects.id }).from(t.projects).where(and(eq(t.projects.id, b.projectId), eq(t.projects.workspaceId, ws.id)));
          if (!p) throw new HttpError(404, "Project not found");
        }
        v.projectId = b.projectId;
      }
      await setTask(id, v);
      break;
    }
    case "create_project": {
      const [p] = await db.insert(t.projects).values({ workspaceId: ws.id, name: b.name, color: b.color ?? "#a3a39b" })
        .onConflictDoUpdate({ target: [t.projects.workspaceId, t.projects.name], set: { name: b.name } }).returning();
      await setTask(id, { projectId: p.id });
      await log("project.created", { name: b.name });
      return Response.json({ ok: true, projectId: p.id });
    }
    case "delete": {
      // Admins, or the person who started it. Removes the sandbox and everything recorded on the task.
      if (!atLeast(role, "admin") && task.createdBy !== user.id) throw new HttpError(403, "Only an admin or the person who started this task can delete it");
      await db.update(t.agentRuns).set({ status: "cancelled" }).where(and(eq(t.agentRuns.taskId, id), inArray(t.agentRuns.status, ["queued", "running"])));
      await sbx.destroy(task.sandboxId).catch(() => {});
      await log("task.deleted", { key: `${ws.taskPrefix}-${task.number}`, title: task.title });
      await db.delete(t.tasks).where(eq(t.tasks.id, id));
      return Response.json({ ok: true, deleted: true });
    }
  }
  return Response.json({ ok: true });
});

/**
 * A project that started empty has no preview yet. Once a change lands (usually the first scaffold),
 * re-run setup so the next tasks get a live preview.
 */
async function resetupIfNoPreview(repo: { id: string; hasPreview: boolean } | null | undefined, workspaceId: string, model: string) {
  if (!repo || repo.hasPreview) return;
  const [setup] = await db.select().from(t.tasks).where(and(eq(t.tasks.repoId, repo.id), eq(t.tasks.workspaceId, workspaceId), eq(t.tasks.kind, "setup")));
  if (!setup || await activeRun(setup.id)) return;
  await db.insert(t.messages).values({ taskId: setup.id, author: "system", body: "A change was merged into a project without a preview yet. Running setup again so new tasks get a live preview." });
  await queueRun(setup.id, "setup", model);
}
