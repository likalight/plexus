// Ask threads, spend cap, member removal.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
const BASE = "http://localhost:3000", OUT = new URL(".", import.meta.url).pathname + "shots/";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = []; const ok = (c, w) => { log(c ? "PASS" : "FAIL", w); if (!c) fails.push(w); };
const sql = (q) => execSync(`psql -h localhost -p 5433 -U foundry foundry -tAc ${JSON.stringify(q)}`).toString().trim();
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message.slice(0, 60)));
await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai"); await page.fill('input[name="email"]', `k4+${run}@school.test`);
await page.click('button:has-text("Sign in")'); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Product manager")'); await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Ask ${run}`); await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', "local:/home/claude/foundry/demo-repo"); await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/);
const ws = page.url().replace(/\/t\/1$/, "");
await page.waitForSelector("text=Environment ready", { timeout: 120000 });

// Ask
await page.goto(`${ws}/ask`);
await page.fill("textarea", "Where does the invoices page live?");
await page.getByRole('button', { name: 'Ask', exact: true }).last().click();
await page.waitForURL(/\/t\/2$/);
await page.waitForSelector("text=Offline demo answer", { timeout: 120000 });
ok(await page.locator("text=index.html").count() > 0, "Ask answered with source files");
await page.screenshot({ path: `${OUT}50-ask.png` });
await page.click('button:has-text("Where is the main page?")');
await page.waitForFunction(() => document.body.innerText.split("Offline demo answer").length > 2, null, { timeout: 120000 });
ok(true, "follow-up chip asked a second question in the thread");
await page.goto(`${ws}/tasks`);
ok(await page.locator("text=Where does the invoices page live?").count() === 0, "Ask threads stay off the task board");
await page.goto(`${ws}/ask`);
ok(await page.locator("text=Where does the invoices page live?").count() > 0, "thread listed on the Ask page");
await page.goto(`${ws}/t/2`);
await page.click('button:has-text("Turn into a task")');
await page.waitForURL(/\/t\/3$/, { timeout: 20000 });
ok(true, "answer turned into a task");

// Spend cap: tiny cap via the DB (mock model uses no tokens, so give the run some)
await page.goto(`${ws}/t/3`);
await page.waitForSelector('button:has-text("Use recommended for the rest")', { timeout: 60000 });
const wsId = sql(`select id from workspaces where slug='${ws.split("/").pop()}'`);
sql(`update workspaces set rules = rules || '{"tokenCap": 10}'::jsonb where id='${wsId}'`);
sql(`update agent_runs set input_tokens = 50 where task_id = (select id from tasks where workspace_id='${wsId}' and number=3)`);
await page.goto(`${ws}/t/3`);
const rec = page.locator('button:has-text("Use recommended for the rest")');
if (await rec.count()) { await rec.first().click(); await page.waitForTimeout(1500); }
await page.keyboard.press("Enter");
await page.waitForSelector("text=Spend cap reached", { timeout: 60000 });
ok(true, "spend cap stopped the agent with a clear message");

// Guardrails page saves
await page.goto(`${ws}/settings?tab=guardrails`);
await page.check('input[name="prApproval"]');
await page.click('button:has-text("Save guardrails")');
await page.waitForTimeout(800);
ok(sql(`select rules->'prApproval' from workspaces where id='${wsId}'`).includes("builder"), "guardrails saved");

// Remove a member
await page.goto(`${ws}/settings?tab=team`);
await page.fill('input[name="email"]', `gone+${run}@school.test`);
await page.click('button:has-text("Invite")');
await page.waitForSelector(`text=gone+${run}@school.test`);
await page.locator(`div:has-text("gone+${run}@school.test") >> button:has-text("Remove")`).last().click();
await page.waitForTimeout(1200);
await page.reload();
ok(await page.locator(`text=gone+${run}@school.test`).count() === 0, "member removed");
log("errors:", errors.length ? errors : "none");
log(fails.length ? `FAILURES: ${fails.join("; ")}` : "ALL PASSED");
await browser.close();
