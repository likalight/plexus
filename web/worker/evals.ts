/**
 * Evals: replay a past task with a candidate model and grade the result.
 *
 * Each case starts a fresh sandbox at the commit the original build started from, gives the candidate the
 * same request and approved plan, and lets it build with the normal tools. Then the repo's test command runs,
 * and a judge model compares the candidate's diff with the change the team actually accepted.
 * Nothing is written to the original task: no steps, messages, branches or PRs.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { db, pool, t } from "@/db";
import { chat, splitModel, type Block, type Msg, type Tool } from "@/lib/llm";
import * as sbx from "@/lib/sandbox";
import { authUrl, remoteFor, repoToken } from "@/lib/githost";
import { isCliModel } from "@/lib/engines";
import { apiKey, context, READ_TOOLS, repoCfg, runTool, systemPrompt, WRITE_TOOLS } from "./agent";

type Case = typeof t.evalCases.$inferSelect;
const MAX_TURNS = 40;

const FINISH: Tool = { name: "finish", description: "Call when the change is complete. Summarise what changed.", input_schema: { type: "object", properties: { summary: { type: "string" } }, required: ["summary"] } };
const GRADE: Tool = {
  name: "submit_grade", description: "Grade the candidate change against the accepted one.",
  input_schema: { type: "object", properties: {
    score: { type: "number", description: "0-100. 100 = does everything the accepted change does, as well or better. 0 = nothing useful." },
    note: { type: "string", description: "Two or three plain sentences: what it got right, what it missed or broke." },
  }, required: ["score", "note"] },
};

/** Claim the oldest queued case. Cases run one at a time per runner. */
export async function claimCase(): Promise<Case | null> {
  const { rows } = await pool.query(`
    update eval_cases set status = 'running', attempts = attempts + 1, heartbeat_at = now()
    where id = (select id from eval_cases where status = 'queued' order by created_at limit 1 for update skip locked)
    returning id`);
  if (!rows[0]) return null;
  const [c] = await db.select().from(t.evalCases).where(eq(t.evalCases.id, rows[0].id));
  return c;
}

/** Cases whose runner died go back once, then fail. */
export async function requeueStaleCases() {
  await pool.query(`
    update eval_cases set status = case when attempts >= 2 then 'failed' else 'queued' end,
      error = case when attempts >= 2 then 'The runner stopped before this case finished. Long replays can outlast the hosted runner: run the laptop worker and try again.' else error end
    where status = 'running' and heartbeat_at < now() - interval '3 minutes'`);
}

async function finishEvalIfDone(evalId: string) {
  const { rows } = await pool.query(`select count(*) filter (where status in ('queued','running'))::int as open from eval_cases where eval_id = $1`, [evalId]);
  if (rows[0].open === 0) await db.update(t.evals).set({ status: "done", finishedAt: new Date() }).where(and(eq(t.evals.id, evalId), eq(t.evals.status, "running")));
}

export async function runCase(c: Case, deadline = Infinity) {
  const beat = setInterval(() => { pool.query("update eval_cases set heartbeat_at = now() where id = $1", [c.id]).catch(() => {}); }, 20_000);
  const started = Date.now();
  let box: string | null = null;
  try {
    const [ev] = await db.select().from(t.evals).where(eq(t.evals.id, c.evalId));
    if (!ev || ev.status === "cancelled") { await db.update(t.evalCases).set({ status: "cancelled" }).where(eq(t.evalCases.id, c.id)); return; }
    await db.update(t.evals).set({ status: "running" }).where(and(eq(t.evals.id, ev.id), eq(t.evals.status, "queued")));
    const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, c.taskId));
    const ctx = await context(task);
    if (!ctx.repo) throw new Error("The task's repository was removed");
    if (!task.baseSha || !task.lastDiff) throw new Error("This task has no recorded build to compare against");
    if (isCliModel(ev.model)) throw new Error("Evals replay with the built-in agent, so pick an API model or your own endpoint");

    // A fresh sandbox at the commit the original build started from.
    const token = await repoToken(ctx.repo, task.createdBy);
    box = await sbx.ensureSandbox(`eval-${c.id}`, repoCfg(ctx.repo), `plexus-eval/${c.id.slice(0, 8)}`, token, null, null);
    let base = task.baseSha;
    const have = await sbx.sh(box, `git cat-file -e ${base}^{commit} 2>/dev/null && echo __have__`, 15_000);
    if (!have.out.includes("__have__")) {
      if (ctx.repo.fullName.startsWith("local:")) {
        // A local folder is copied fresh into each sandbox, so commit ids differ: replay from the copy as it is.
        base = (await sbx.sh(box, "git rev-parse HEAD", 15_000)).out.trim();
      } else {
        const url = authUrl(remoteFor({ provider: ctx.repo.provider, fullName: ctx.repo.fullName }), token);
        await sbx.sh(box, `git fetch -q --depth 1 '${url}' ${base} 2>&1`, 180_000);
      }
    }
    const co = await sbx.sh(box, `git checkout -q --detach ${base} 2>&1 && echo __ok__`, 60_000);
    if (!co.out.includes("__ok__")) throw new Error(`Couldn't check out the original starting commit: ${co.out.slice(-300)}`);

    // The candidate builds with the same request and plan the original build had.
    const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, task.id)).orderBy(desc(t.plans.version)).limit(1);
    const variant = plan?.chosenVariant != null ? plan.variants[plan.chosenVariant] : null;
    const firstUser = `TASK: ${task.title}\n\n${task.description}\n\nApproved plan:\n${plan?.bodyMd ?? "(no plan; infer from the request)"}${variant ? `\n\nChosen option: ${variant.title} — ${variant.summary}` : ""}`;
    const tools = [...READ_TOOLS, ...WRITE_TOOLS.filter((x) => x.name !== "finish"), FINISH];
    const fakeRun = { id: `eval:${c.id}`, taskId: task.id, kind: "build" } as typeof t.agentRuns.$inferSelect;
    const key = await apiKey(task.workspaceId, ev.model);
    const system = systemPrompt("build", ctx);
    const messages: Msg[] = [{ role: "user", content: [{ type: "text", text: firstUser }] }];
    let finished = false, turns = 0;
    for (; turns < MAX_TURNS && !finished; turns++) {
      if (Date.now() > deadline) throw new Error("Ran out of time on the hosted runner. Run the laptop worker for long replays.");
      const res = await chat({ modelId: ev.model, apiKey: key, system, messages, tools });
      await db.update(t.evalCases).set({ inputTokens: sql`${t.evalCases.inputTokens} + ${res.usage.input}`, outputTokens: sql`${t.evalCases.outputTokens} + ${res.usage.output}` }).where(eq(t.evalCases.id, c.id));
      messages.push({ role: "assistant", content: res.content });
      const calls = res.content.filter((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }>[];
      if (!calls.length) { messages.push({ role: "user", content: [{ type: "text", text: "Continue. When done, call finish." }] }); continue; }
      const results: Block[] = [];
      for (const call of calls) {
        if (call.name === "finish") { finished = true; break; }
        const r = await runTool(call.name, call.input, box, fakeRun);
        results.push({ type: "tool_result", tool_use_id: call.id, content: r.out || "(empty)", is_error: r.err });
      }
      if (!finished) messages.push({ role: "user", content: results });
    }

    const d = (await sbx.sh(box, `git add -A -N . && git diff --no-color ${base} -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' ':!.plexus' | head -c 200000`, 30_000)).out;
    let testsPassed: boolean | null = null;
    if (ctx.repo.testCommand) testsPassed = (await sbx.sh(box, ctx.repo.testCommand, 300_000)).code === 0;

    const { score, note } = d.trim()
      ? await grade(task.workspaceId, ev.judgeModel, task, plan?.bodyMd ?? "", task.lastDiff, d)
      : { score: 0, note: "The candidate made no changes." };
    await db.update(t.evalCases).set({
      status: "done", finished, turns, score, note, diff: d.slice(0, 200_000), testsPassed, durationMs: Date.now() - started,
    }).where(eq(t.evalCases.id, c.id));
  } catch (e) {
    await db.update(t.evalCases).set({ status: "failed", error: (e as Error).message.slice(0, 2000), durationMs: Date.now() - started }).where(eq(t.evalCases.id, c.id));
  } finally {
    clearInterval(beat);
    await sbx.destroy(box).catch(() => {});
    await finishEvalIfDone(c.evalId);
  }
}

/** A judge model compares the candidate's diff with the change the team accepted. */
async function grade(workspaceId: string, judgeModel: string, task: typeof t.tasks.$inferSelect, plan: string, accepted: string, candidate: string) {
  if (splitModel(judgeModel).provider === "mock") return mockGrade(accepted, candidate);
  const key = await apiKey(workspaceId, judgeModel);
  const res = await chat({
    modelId: judgeModel, apiKey: key, maxTokens: 1500, tools: [GRADE],
    system: "You grade a candidate code change against the change a team actually accepted for the same task. Judge whether the candidate achieves the same outcome, not whether it is textually identical: a different but correct approach can score high. Penalise missing behaviour, bugs, unrelated edits and broken code. Call submit_grade once.",
    messages: [{ role: "user", content: [{ type: "text", text: `TASK: ${task.title}\n\n${task.description}\n\nPLAN:\n${plan.slice(0, 20000)}\n\nACCEPTED CHANGE:\n\`\`\`diff\n${accepted.slice(0, 60000)}\n\`\`\`\n\nCANDIDATE CHANGE:\n\`\`\`diff\n${candidate.slice(0, 60000)}\n\`\`\`` }] }],
  });
  const call = res.content.find((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }> | undefined;
  const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join(" ");
  const score = Math.round(Math.max(0, Math.min(100, Number(call?.input.score ?? text.match(/\b(\d{1,3})\b/)?.[1] ?? 0))));
  return { score, note: String(call?.input.note ?? text).slice(0, 2000) || "No note." };
}

/** Offline judge: how many of the accepted change's added lines the candidate also added. */
function mockGrade(accepted: string, candidate: string) {
  const added = (d: string) => new Set(d.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).map((l) => l.slice(1).trim()).filter(Boolean));
  const a = added(accepted), c = added(candidate);
  const hit = [...a].filter((l) => c.has(l)).length;
  const score = a.size ? Math.round((hit / a.size) * 100) : 0;
  return { score, note: `Offline judge: the candidate added ${hit} of the ${a.size} lines the accepted change added. Pick a real judge model for a meaningful grade.` };
}
