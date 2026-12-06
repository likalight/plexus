/**
 * Runs queued agent work. Used two ways:
 * - the laptop worker (worker/index.ts) loops over drain() forever;
 * - on Vercel, kick() drains the queue in the background of an ordinary request,
 *   so the hosted app works with no machine of yours switched on.
 */
import { after } from "next/server";
import { eq } from "drizzle-orm";
import { pool, db, t, notifyTask } from "@/db";
import { execute } from "@/worker/agent";
import { claimCase, requeueStaleCases, runCase } from "@/worker/evals";
import { claimTriage, runTriage } from "./support";
import { checkRunLimit } from "./plans";
import { fireEvent, tickSchedules } from "./automations";
import { Yield, clearDeadline, setDeadline } from "./engines";
import * as sbx from "./sandbox";

type Run = typeof t.agentRuns.$inferSelect;
const MAX_ATTEMPTS = 3;

/** Claim the oldest queued run whose task has nothing else running. Serialized by an advisory lock. */
export async function claim(): Promise<Run | null> {
  const c = await pool.connect();
  let rows: { id: string }[] = [];
  try {
    await c.query("begin");
    await c.query("select pg_advisory_xact_lock(7349001)");
    ({ rows } = await c.query(`
      update agent_runs set status = 'running', started_at = coalesce(started_at, now()), heartbeat_at = now(), attempts = attempts + 1
      where status = 'queued' and id = (
        select r.id from agent_runs r
        where r.status = 'queued'
          and not exists (select 1 from agent_runs x where x.task_id = r.task_id and x.status = 'running'
            -- Hive agents (lanes) on one task build side by side; anything else waits its turn.
            and not (x.lane is not null and r.lane is not null))
        order by r.created_at limit 1
      ) returning id`));
    await c.query("commit");
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
  if (!rows[0]) return null;
  const [run] = await db.select().from(t.agentRuns).where(eq(t.agentRuns.id, rows[0].id));
  return run;
}

/** Runs whose runner stopped heartbeating go back to the queue, or fail after too many tries. */
export async function requeueStale() {
  const { rows } = await pool.query(`
    update agent_runs set status = case when attempts >= ${MAX_ATTEMPTS} then 'failed'::run_status else 'queued'::run_status end,
      started_at = case when attempts >= ${MAX_ATTEMPTS} or state is not null then started_at else null end,
      finished_at = case when attempts >= ${MAX_ATTEMPTS} then now() else null end,
      error = case when attempts >= ${MAX_ATTEMPTS} then 'Stopped ${MAX_ATTEMPTS} times before finishing. Long runs can outlast the hosted runner: start the laptop worker (npm run worker:hosted) and retry.' else error end
    where status = 'running' and coalesce(heartbeat_at, started_at) < now() - interval '2 minutes'
    returning task_id, status`);
  for (const r of rows as { task_id: string; status: string }[]) {
    if (r.status === "failed") await db.insert(t.messages).values({ taskId: r.task_id, author: "system", body: "An agent run kept stopping before it finished and was marked failed." });
    await notifyTask(r.task_id, "run");
  }
}

/** Execute one claimed run to completion, recording success or failure. */
export async function runOne(run: Run, label = "runner", deadline = Infinity) {
  console.log(`[${label}] ${run.kind} run ${run.id} (task ${run.taskId}, ${run.model})`);
  await notifyTask(run.taskId, "run");
  const beat = setInterval(() => {
    pool.query("update agent_runs set heartbeat_at = now() where id = $1", [run.id]).catch(() => {});
  }, 20_000);
  setDeadline(run.id, deadline);
  try {
    if (!run.state) {
      const { rows } = await pool.query("select w.id, w.plan from workspaces w join tasks k on k.workspace_id = w.id where k.id = $1", [run.taskId]);
      if (rows[0]) await checkRunLimit(rows[0].id, rows[0].plan);
    }
    await execute(run);
    await db.update(t.agentRuns).set({ status: "done", finishedAt: new Date() }).where(eq(t.agentRuns.id, run.id));
  } catch (e) {
    if (e instanceof Yield) {
      // Still working in the sandbox: hand back to the queue with progress saved. Not a failed attempt.
      await pool.query("update agent_runs set status = 'queued', attempts = greatest(attempts - 1, 0), heartbeat_at = now() where id = $1 and status = 'running'", [run.id]);
      return;
    }
    const msg = (e as Error).message;
    console.error(`[${label}] run ${run.id} failed:`, msg);
    await db.update(t.agentRuns).set({ status: msg === "cancelled" ? "cancelled" : "failed", error: msg.slice(0, 4000), finishedAt: new Date() }).where(eq(t.agentRuns.id, run.id));
    if (msg !== "cancelled") {
      await db.insert(t.messages).values({ taskId: run.taskId, author: "system", body: `The ${run.kind} run failed: ${msg.slice(0, 600)}` });
      const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, run.taskId));
      if (task) await fireEvent(task.workspaceId, "run.failed", { title: `${task.title} (${run.kind} failed)`, body: msg.slice(0, 1500), sourceRef: task.sourceRef }).catch(() => {});
    }
  } finally {
    clearDeadline(run.id);
    clearInterval(beat);
    await notifyTask(run.taskId, "run");
  }
}

/**
 * Save idle task sandboxes as snapshots and stop them (Vercel). The next use resumes from the snapshot
 * with the task's work restored, so nothing is lost when a sandbox would otherwise time out.
 */
export async function pauseIdle(limit = 2) {
  const { rows } = await pool.query(`
    select t.id, t.sandbox_id from tasks t
    where t.sandbox_id like 'vercel:%' and t.paused_snapshot_id is null and t.kind = 'change'
      and t.status in ('planning', 'in_progress', 'in_review') and t.updated_at < now() - interval '30 minutes'
      and not exists (select 1 from agent_runs r where r.task_id = t.id and r.status in ('queued', 'running'))
    order by t.updated_at limit ${limit}`);
  for (const r of rows as { id: string; sandbox_id: string }[]) {
    try {
      const snap = await sbx.pause(r.sandbox_id);
      if (snap) {
        await db.update(t.tasks).set({ pausedSnapshotId: snap, sandboxId: null, previewUrl: null }).where(eq(t.tasks.id, r.id));
        await db.insert(t.messages).values({ taskId: r.id, author: "system", body: "Sandbox paused after 30 minutes idle. It resumes with your work the next time an agent runs or you open the preview." });
        await notifyTask(r.id, "task");
      }
    } catch (e) { console.error("pause", r.id, (e as Error).message); }
  }
}

let lastTick = 0;
/**
 * Work through the queue until it's empty or the time budget is spent.
 * A new run is only started while there's plenty of budget left, so runs aren't cut off mid-way.
 */
export async function drain(budgetMs: number, label = "runner") {
  const start = Date.now();
  await requeueStale().catch(() => {});
  if (Date.now() - lastTick > 30_000) {
    lastTick = Date.now();
    await tickSchedules().catch((e) => console.error("automations", e));
    await pauseIdle().catch((e) => console.error("pause", e));
  }
  let n = 0;
  // Support triage is quick and customers are waiting: it goes first.
  for (let i = 0; i < 10; i++) {
    const tk = await claimTriage().catch((e) => { console.error(e); return null; });
    if (!tk) break;
    await runTriage(tk);
    n++;
  }
  while (Date.now() - start < budgetMs * 0.25) {
    const run = await claim().catch((e) => { console.error(e); return null; });
    if (!run) break;
    await runOne(run, label, start + budgetMs - 30_000);
    n++;
  }
  // Eval replays only use what's left once agent work is done: people's tasks come first.
  await requeueStaleCases().catch(() => {});
  while (Date.now() - start < budgetMs * 0.25) {
    const c = await claimCase().catch((e) => { console.error(e); return null; });
    if (!c) break;
    await runCase(c, start + budgetMs - 30_000);
    n++;
  }
  return n;
}

/** Whether this deployment runs agents itself (on Vercel, unless turned off for a laptop worker). */
export const RUNS_ON_VERCEL = !!process.env.VERCEL && process.env.RUN_AGENTS_ON_VERCEL !== "0";

/**
 * Drain the queue after the current response is sent. Cheap when there's nothing queued.
 * Call it from requests that people make often (page loads, task polling).
 */
export function kick() {
  if (!RUNS_ON_VERCEL) return;
  try { after(() => drain(270_000, "vercel").catch((e) => console.error("drain", e))); } catch { /* outside a request */ }
}
