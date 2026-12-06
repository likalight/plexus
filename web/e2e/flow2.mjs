// New features: role-split questions + chat answers, Decisions, merge rules gate, proof (video + flow),
// automations (event + run now), plan → task, console view.
import { chromium } from "playwright-core";

const BASE = "http://localhost:3000";
const OUT = new URL(".", import.meta.url).pathname + "shots/";
const REPO = "local:/home/claude/foundry/demo-repo";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ok = (cond, what) => { log(cond ? "PASS" : "FAIL", what); if (!cond) failures.push(what); };
const failures = [];

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const shot = (n) => page.screenshot({ path: `${OUT}${n}.png` });

await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai");
await page.fill('input[name="email"]', `k2+${run}@school.test`);
await page.click('button:has-text("Sign in")');
await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Product manager")');
await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Proof ${run}`);
await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', REPO);
await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/, { timeout: 30000 });
const ws = page.url().replace(/\/t\/1$/, "");
await page.waitForSelector("text=Environment ready", { timeout: 120000 });
log("workspace ready", ws);

// Merge rule: approvers+admins, block medium and up.
await page.goto(`${ws}/settings?tab=rules`);
await page.check('input[name="roles"][value="approver"]');
await page.check('input[name="roles"][value="admin"]');
await page.check('input[name="block"][value="medium"]');
await page.click('button:has-text("Save rules")');
await page.waitForTimeout(800);
await shot("30-rules");

// Automation from a template: changelog after merge (plans and builds).
await page.goto(`${ws}/automations?new=1`);
await page.click('button:has-text("Changelog after merge")');
await page.click('button:has-text("Create automation")');
await page.waitForSelector("text=When a pull request is merged");
await shot("31-automations");
ok(true, "automation created");

// Task with role-split questions.
await page.goto(ws);
await page.fill("textarea", "Add an Export to CSV button to the invoices page.");
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/2$/);
await page.waitForSelector("text=Who is this mainly for", { timeout: 120000 });
ok(await page.locator("button:has-text('Product · you')").count() > 0, "questions open on the viewer's discipline tab");
await shot("32-questions");
// Answer Q1 from the chat.
await page.fill('textarea[placeholder^="Comment on the plan"]', "Q1: B");
await page.keyboard.press("Enter");
await page.waitForSelector("text=Answered by you", { timeout: 10000 });
ok(true, "chat reply 'Q1: B' answered Q1");
// Answer the design question by clicking.
await page.click("button:has-text('Design')");
await page.click("button:has-text('In its own section')");
await page.waitForTimeout(1500);
await page.click("button:has-text('Use recommended for the rest')");
await page.waitForSelector('button:has-text("Approve option A & build")', { timeout: 120000 });
await page.click("button:has-text('Decisions')");
await page.waitForSelector("text=New users");
ok(await page.locator("text=In its own section").count() > 0 && await page.locator("text=Recommended default").count() > 0, "Decisions view lists all answers and who gave them");
await shot("33-decisions");

// Build → review (medium finding) → gate locks.
await page.click('button:has-text("Approve option A & build")');
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
await page.waitForFunction(() => document.body.innerText.includes("Merge locked") || document.body.innerText.includes("🔒"), null, { timeout: 120000 }).catch(() => {});
await page.getByRole("button", { name: "Review", exact: true }).click();
await page.waitForSelector("text=No test covers the new behaviour", { timeout: 60000 });
ok(await page.locator("text=Merge locked").count() > 0, "review gate locks merge on a medium finding");
ok(await page.locator('button:has-text("Accept change")').isDisabled(), "Accept button disabled while locked");
await shot("34-gate-locked");

// Proof: wait for QA video and flow chart.
await page.waitForFunction(() => document.body.innerText.includes("QA recording"), null, { timeout: 150000 }).catch(() => {});
await page.reload();
await page.getByRole("button", { name: "Proof", exact: true }).click();
await page.waitForSelector("text=Logic that changed", { timeout: 20000 });
await page.waitForSelector("figure svg", { timeout: 20000 }).catch(() => {});
ok(await page.locator("figure svg").count() > 0, "flow chart rendered with Mermaid");
ok(await page.locator("video").count() > 0, "walkthrough video present");
const vsrc = await page.locator("video").first().getAttribute("src").catch(() => null);
if (vsrc) { const r = await page.request.get(BASE + vsrc); ok(r.status() === 200 && r.headers()["content-type"] === "video/webm", `video served (${r.status()})`); }
await shot("35-proof");

// Relax the rule to critical/high → unlocked → accept → automation fires.
await page.goto(`${ws}/settings?tab=rules`);
await page.uncheck('input[name="block"][value="medium"]');
await page.click('button:has-text("Save rules")');
await page.waitForTimeout(800);
await page.goto(`${ws}/t/2`);
await page.getByRole("button", { name: "Review", exact: true }).click();
await page.waitForSelector("text=✓ Passing", { timeout: 15000 });
ok(true, "gate passes once medium no longer blocks");
await page.click('button:has-text("Accept change")');
await page.locator("header").getByText("Done", { exact: true }).waitFor({ timeout: 15000 });
await page.goto(`${ws}/automations`);
await page.waitForSelector("text=Changelog after merge:", { timeout: 15000 });
ok(true, "task.merged fired the changelog automation");
await shot("36-automation-ran");
// The automation task plans and builds without approval.
await page.click("text=Changelog after merge:");
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
ok(true, "automation task built without waiting for approval");

// Plan mode → Create task from plan.
await page.goto(ws);
await page.click('button:has-text("Plan")');
await page.fill("textarea", "Plan a dark mode for the dashboard.");
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/\d+$/);
await page.waitForSelector("text=Use recommended for the rest", { timeout: 120000 });
await page.click("button:has-text('Use recommended for the rest')");
await page.waitForSelector('button:has-text("Create task from plan")', { timeout: 120000 });
const planUrl = page.url();
await page.click('button:has-text("Create task from plan")');
await page.waitForURL((u) => u.toString() !== planUrl, { timeout: 15000 });
await page.waitForSelector('button:has-text("Approve option A & build")', { timeout: 15000 });
ok(true, "plan became a task with the plan ready to approve");
await shot("37-plan-to-task");

// Console view.
await page.goto(`${ws}/tasks?view=console&t=2`);
await page.waitForSelector("text=Pick a task", { timeout: 3000 }).catch(() => {});
ok(await page.locator("text=Add an Export to CSV").count() > 0, "console shows list and the open task's session");
await shot("38-console");

log("page errors:", errors.length ? errors.slice(0, 5) : "none");
log(failures.length ? `FAILURES: ${failures.join("; ")}` : "ALL PASSED");
await browser.close();
