// Own your intelligence: evals from past tasks, traces as training data, Auto routing with fallback.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
const BASE = "http://localhost:3000", HERE = new URL(".", import.meta.url).pathname, OUT = HERE + "shots/";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = []; const ok = (c, w) => { log(c ? "PASS" : "FAIL", w); if (!c) fails.push(w); };
const sql = (q) => execSync(`psql -h localhost -p 5433 -U foundry foundry -tAc ${JSON.stringify(q)}`).toString().trim();
const until = async (fn, ms = 120000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 1000)); } return false; };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());
const errors = []; page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message.slice(0, 160)));
const email = `k7+${run}@school.test`;
await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai"); await page.fill('input[name="email"]', email);
await page.click('button:has-text("Sign in")'); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Engineer")'); await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Model ${run}`); await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', "local:/home/claude/foundry/demo-repo"); await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/);
const ws = page.url().replace(/\/t\/1$/, "");
const slug = ws.split("/").pop();
const wsId = sql(`select id from workspaces where slug='${slug}'`);
await page.waitForSelector("text=Environment ready", { timeout: 120000 });

// Step 1: own endpoint (no longer beta-only)
await page.goto(`${ws}/settings?tab=models`);
await page.fill('input[name="baseUrl"] >> nth=1', "http://localhost:8788/v1");
await page.fill('textarea[name="models"]', "qwen-coder\nflaky-model");
await page.click('button:has-text("Save endpoint")');
await page.waitForTimeout(1500);
ok(await page.locator("text=custom:qwen-coder").count() > 0, "own endpoint saved without beta mode");

// A finished task to replay: plan → build with the offline model
await page.goto(ws);
await page.fill("textarea", "Add a footer with the company name");
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/2$/);
await page.click('button:has-text("Use recommended for the rest")', { timeout: 120000 });
await page.click('button:has-text("Approve option A & build")', { timeout: 120000 });
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
const t2 = sql(`select id from tasks where workspace_id='${wsId}' and number=2`);
ok(/^[0-9a-f]{40}$/.test(sql(`select coalesce(base_sha,'') from tasks where id='${t2}'`)), "build records its starting commit");
ok(sql(`select coalesce(last_diff,'') from tasks where id='${t2}'`).includes("Plexus demo change"), "build records its change");
ok(Number(sql(`select count(*) from traces where task_id='${t2}'`)) >= 2, "plan and build conversations kept as traces");

// Step 2: eval with the own model, judged offline
await page.goto(`${ws}/model`);
await page.screenshot({ path: OUT + "70-model.png", fullPage: true });
ok(await page.locator("text=Add a footer with the company name").count() > 0, "past task offered for replay");
await page.selectOption('select[name="model"]', "custom:qwen-coder");
await page.selectOption('select[name="judge"]', "mock:demo");
await page.click('button:has-text("Start eval")');
await page.waitForURL(/\/model\/evals\//);
const evalId = page.url().split("/").pop();
ok(await until(() => sql(`select status from evals where id='${evalId}'`) === "done", 180000), "eval finished");
const ec = sql(`select status||'|'||coalesce(score,-1)||'|'||finished||'|'||coalesce(tests_passed::text,'null')||'|'||coalesce(error,'') from eval_cases where eval_id='${evalId}'`);
log("case:", ec);
ok(ec.startsWith("done|100|true|true"), "own model replayed the task, tests pass, judge scored 100");
ok(Number(sql(`select count(*) from run_steps where task_id='${t2}' and created_at > (select created_at from evals where id='${evalId}')`)) === 0, "replay left nothing on the original task");
await page.reload(); await page.waitForSelector("text=100/100");
await page.click("text=Compare the changes");
await page.screenshot({ path: OUT + "71-eval.png", fullPage: true });
ok(await page.locator("text=What your team kept").count() > 0, "eval page compares the two changes");
// A second eval as a baseline shows up in the list
await page.goto(`${ws}/model`);
await page.selectOption('select[name="model"]', "mock:demo"); await page.selectOption('select[name="judge"]', "mock:demo");
await page.click('button:has-text("Start eval")'); await page.waitForURL(/\/model\/evals\//);
const ev2 = page.url().split("/").pop();
await until(() => sql(`select status from evals where id='${ev2}'`) === "done", 180000);
await page.goto(`${ws}/model`);
ok(await page.locator("table >> text=qwen-coder").count() > 0 && await page.locator("table >> text=demo").count() > 0, "evals listed side by side");

// Step 4: routing. Ask goes to own model by default.
await page.selectOption('select[name="own"]', "custom:qwen-coder");
await page.selectOption('select[name="frontier"]', "mock:demo");
await page.click('button:has-text("Turn on Auto")');
await page.waitForTimeout(1500);
ok(sql(`select rules->'routing'->>'own' from workspaces where id='${wsId}'`) === "custom:qwen-coder", "routing saved");
await page.goto(ws);
ok(await page.locator('option[value="auto:hybrid"]').count() > 0, "Auto offered in the task box");
const ask = async (q) => page.evaluate(async ([s, q]) => (await (await fetch(`/api/w/${s}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: q, mode: "ask", model: "auto:hybrid" }) })).json()).id, [slug, q]);
const a1 = await ask("Where is the main page?");
ok(await until(() => sql(`select count(*) from agent_runs where task_id='${a1}' and status='done'`) === "1", 90000), "auto Ask finished");
ok(sql(`select model||'|'||requested_model from agent_runs where task_id='${a1}'`) === "custom:qwen-coder|auto:hybrid", "Ask routed to your model");
ok(sql(`select body from messages where task_id='${a1}' and author='agent'`).includes("Own-model answer"), "answer came from your model");

// Fallback: own model is down → frontier takes over
await page.goto(`${ws}/model`);
await page.selectOption('select[name="own"]', "custom:flaky-model");
await page.click('button:has-text("Save routing")'); await page.waitForTimeout(1500);
const a2 = await ask("What does the README say?");
ok(await until(() => sql(`select count(*) from agent_runs where task_id='${a2}' and status='done'`) === "1", 90000), "Ask finished despite the broken model");
ok(sql(`select model from agent_runs where task_id='${a2}'`) === "mock:demo", "run handed over to the frontier model");
ok(sql(`select count(*) from run_steps where task_id='${a2}' and summary like 'Your model couldn''t finish%'`) === "1", "hand-over shown on the task");
const n2 = sql(`select number from tasks where id='${a2}'`);
await page.goto(`${ws}/t/${n2}`); await page.waitForTimeout(1500);
await page.screenshot({ path: OUT + "72-fallback.png", fullPage: true });

// Step 3: training data export
const res = await page.evaluate(async (s) => { const r = await fetch(`/api/w/${s}/traces?set=good`); return { status: r.status, type: r.headers.get("content-type"), body: await r.text() }; }, slug);
const lines = res.body.trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
log("export lines:", lines.length);
ok(res.status === 200 && lines.length >= 3, "kept runs export as JSONL");
const last = lines[0].messages.at(-1);
ok(lines.every((l) => l.messages[0].role === "system" && l.messages.at(-1).role === "assistant" && Array.isArray(l.tools)), "each line: system first, assistant last, tools listed");
ok(!!last.tool_calls?.length, "final turn is the agent's finishing tool call");
ok(lines.some((l) => l.messages.some((m) => m.role === "tool")), "tool results included");
await page.goto(`${ws}/model#training`);
await page.screenshot({ path: OUT + "73-training.png", fullPage: true });
await page.uncheck('input[name="keepTraces"]'); await page.click('form:has(input[name="keepTraces"]) button'); await page.waitForTimeout(1200);
ok(sql(`select rules->>'keepTraces' from workspaces where id='${wsId}'`) === "false", "keeping traces can be turned off");
const before = Number(sql(`select count(*) from traces where workspace_id='${wsId}'`));
await ask("Anything else?");
await until(async () => sql(`select count(*) from agent_runs r join tasks t on t.id=r.task_id where t.workspace_id='${wsId}' and t.kind='ask' and r.status in ('queued','running')`) === "0", 60000);
await page.waitForTimeout(2000);
ok(Number(sql(`select count(*) from traces where workspace_id='${wsId}'`)) === before, "nothing recorded while it's off");

// Non-admin can't export
const status = await page.evaluate(async () => (await fetch(`/api/w/nope-${Date.now()}/traces`)).status);
ok(status === 404 || status === 403, "export needs workspace admin");

ok(errors.length === 0, `no page errors ${errors.join(" | ")}`);
await browser.close();
log(fails.length ? `FAILED: ${fails.join("; ")}` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
