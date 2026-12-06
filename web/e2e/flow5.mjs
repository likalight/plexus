// Review follow-ups (manual + automatic), beta switch, own model endpoint, GitLab repo validation, Claude endpoint form.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
const BASE = "http://localhost:3000", OUT = new URL(".", import.meta.url).pathname + "shots/";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = []; const ok = (c, w) => { log(c ? "PASS" : "FAIL", w); if (!c) fails.push(w); };
const sql = (q) => execSync(`psql -h localhost -p 5433 -U foundry foundry -tAc ${JSON.stringify(q)}`).toString().trim();
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = []; page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message.slice(0, 80)));
await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai"); await page.fill('input[name="email"]', `k5+${run}@school.test`);
await page.click('button:has-text("Sign in")'); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Product manager")'); await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Follow ${run}`); await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', "local:/home/claude/foundry/demo-repo"); await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/);
const ws = page.url().replace(/\/t\/1$/, "");
const slug = ws.split("/").pop();
const wsId = sql(`select id from workspaces where slug='${slug}'`);
await page.waitForSelector("text=Environment ready", { timeout: 120000 });

// Task → plan → build → review
await page.goto(ws);
await page.fill("textarea", "Add a help link to the header.");
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/2$/);
await page.waitForSelector('button:has-text("Use recommended for the rest")', { timeout: 120000 });
await page.click('button:has-text("Use recommended for the rest")');
await page.waitForSelector('button:has-text("Approve option A & build")', { timeout: 120000 });
await page.click('button:has-text("Approve option A & build")');
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
const taskId = sql(`select t.id from tasks t where t.workspace_id='${wsId}' and t.number=2`);
const waitIdle = async () => { for (let i = 0; i < 90; i++) { if (sql(`select count(*) from agent_runs where task_id='${taskId}' and status in ('queued','running')`) === "0") return; await page.waitForTimeout(1000); } };
await waitIdle();
await page.reload();
await page.getByRole("button", { name: "Review", exact: true }).click();
const btn = page.locator('button:has-text("to the builder")');
await btn.waitFor({ timeout: 30000 });
ok(true, "review card offers to send findings to the builder");
const builds0 = Number(sql(`select count(*) from agent_runs where task_id='${taskId}' and kind='build'`));
await btn.click();
ok((await page.locator("#follow-up").inputValue()).includes("[medium] No test covers"), "message is prefilled with the actionable findings only");
ok(!(await page.locator("#follow-up").inputValue()).includes("Marker comment"), "low findings are left out");
await page.click('button:has-text("Send and rebuild")');
await page.waitForTimeout(2500);
ok(Number(sql(`select count(*) from agent_runs where task_id='${taskId}' and kind='build'`)) === builds0 + 1, "a new build run was queued");
ok(sql(`select count(*) from messages where task_id='${taskId}' and meta->'reviewFollowUp'->>'auto'='false'`) === "1", "follow-up saved as a message from the person");
await page.screenshot({ path: OUT + "f5-followup.png" });

// Automatic follow-ups
await waitIdle();
await page.goto(`${ws}/settings?tab=you`);
await page.check('input[name="autoFollowUps"]');
await page.click('form:has(input[name="autoFollowUps"]) button:has-text("Save")');
await page.waitForTimeout(1000);
ok(sql(`select prefs->>'autoFollowUps' from users where email='k5+${run}@school.test'`) === "true", "auto follow-up preference saved to the account");
// The rebuild's review runs; wait for the chain to settle, then count automatic rounds.
for (let i = 0; i < 180; i++) { await page.waitForTimeout(2000); if (Number(sql(`select count(*) from messages where task_id='${taskId}' and meta->'reviewFollowUp'->>'auto'='true'`)) >= 2 && sql(`select count(*) from agent_runs where task_id='${taskId}' and status in ('queued','running')`) === "0") break; }
await page.goto(`${ws}/t/2`); await page.getByRole("button", { name: "Review", exact: true }).click();
await page.getByRole("button", { name: "Run review again" }).click();
await page.waitForTimeout(1500); await waitIdle();
const autos = Number(sql(`select count(*) from messages where task_id='${taskId}' and meta->'reviewFollowUp'->>'auto'='true'`));
ok(autos === 2, `automatic follow-ups stop at 2 rounds (got ${autos})`);
ok(Number(sql(`select count(*) from run_steps where task_id='${taskId}' and summary like 'Automatic follow-ups stop%'`)) >= 1, "the run says it handed over to the team");

// Beta switch + own model endpoint
await page.goto(`${ws}/settings?tab=models`);
ok(await page.locator("text=Your own model (beta)").count() === 0, "own-model section hidden without beta");
await page.goto(`${ws}/settings?tab=you`);
await page.check('text=Show beta features on this device');
await page.goto(`${ws}/settings?tab=models`);
await page.waitForSelector("text=Your own model (beta)");
ok(true, "beta switch reveals the own-model section");
await page.fill('input[name="baseUrl"] >> nth=1', "http://localhost:8788/v1");
await page.fill('textarea[name="models"]', "qwen3-coder-30b");
await page.click('button:has-text("Save endpoint")');
await page.waitForTimeout(1200);
await page.goto(`${ws}/ask`);
const opts = await page.locator("select option").allTextContents();
ok(opts.some((o) => o.includes("qwen3-coder-30b (your endpoint)")), "endpoint models appear in the model picker");
await page.selectOption("select", "custom:qwen3-coder-30b").catch(async () => { await page.locator("select").last().selectOption("custom:qwen3-coder-30b"); });
await page.fill("textarea", "Where is the main page?");
await page.getByRole("button", { name: "Ask", exact: true }).last().click();
await page.waitForSelector("text=Own-model answer from qwen3-coder-30b", { timeout: 90000 });
ok(true, "Ask answered through the workspace's own OpenAI-compatible endpoint");

// Claude Code endpoint form + GitLab repo checks
await page.goto(`${ws}/settings?tab=models`);
await page.selectOption('select[name="mode"]', "gateway");
await page.fill('input[name="baseUrl"] >> nth=0', "https://llm.example.com");
await page.fill('input[name="authToken"]', "gw-test-123456");
await page.click('button:has-text("Save connection")');
await page.waitForSelector("text=Gateway · https://llm.example.com");
ok(true, "Claude Code gateway saved");
await page.goto(`${ws}/settings?tab=repos`);
await page.fill('input[name="fullName"] >> nth=-1', "gitlab:acme/web");
await page.locator('button:has-text("Connect")').last().click().catch(() => {});
await page.locator('form button.btn-primary').last().click().catch(() => {});
await page.waitForTimeout(1500);
ok(sql(`select count(*) from repos where workspace_id='${wsId}' and provider='gitlab'`) === "0", "GitLab repo refused until a token is saved");
await page.goto(`${ws}/settings?tab=integrations`);
ok(await page.locator("text=Bitbucket").count() > 0, "Bitbucket card shown");
log("errors:", errors.length ? JSON.stringify(errors) : "none");
log(fails.length ? `FAILURES: ${fails.join("; ")}` : "ALL PASSED");
await browser.close();
