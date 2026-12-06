// End-to-end: sign in, onboard with the demo repo and offline model, wait for setup,
// create a task, approve the plan, wait for build + review + QA, steer, check pages. Two users for presence.
import { chromium } from "playwright-core";

const BASE = "http://localhost:3000";
const OUT = new URL(".", import.meta.url).pathname + "shots/";
const REPO = "local:/home/claude/foundry/demo-repo";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errors.push(page.url() + " :: " + m.text()); });
const shot = (n) => page.screenshot({ path: `${OUT}${n}.png` });

async function login(p, name, email) {
  await p.goto(`${BASE}/login`);
  await p.fill('input[name="name"]', name);
  await p.fill('input[name="email"]', email);
  await p.click('button:has-text("Sign in")');
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 20000 });
}

await login(page, "Kalai", `kalai3+${run}@school.test`);
log("logged in →", page.url());
await shot("01-onboarding");

// Onboarding
await page.click('button:has-text("Product manager")');
await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Studio ${run}`);
await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', REPO);
await page.click('button:has-text("Continue")');
await shot("02-preview-data");
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/, { timeout: 30000 });
log("setup task →", page.url());
const wsUrl = page.url().replace(/\/t\/1$/, "");

await page.waitForSelector("text=Environment ready", { timeout: 120000 });
await page.waitForTimeout(1500);
log("environment ready");
await shot("03-setup-done");

// Create a task from Home
await page.goto(wsUrl);
await shot("04-home");
await page.fill("textarea", "Add an Export to CSV button to the invoices page. Only export rows that match the current filters.");
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/2$/, { timeout: 20000 });
log("task 2 created");
await page.waitForSelector('button:has-text("Use recommended for the rest")', { timeout: 120000 });
await shot("05a-questions");
await page.click('button:has-text("Use recommended for the rest")');
log("answered planner questions");
await page.waitForSelector('button:has-text("Approve option A & build")', { timeout: 120000 });
log("plan ready");
await shot("05-plan");
log("brief shown:", await page.locator("text=Grounded in").count() > 0);

// Second user joins the same task for presence (invite first as admin).
await page.goto(`${wsUrl}/settings?tab=team`);
await page.fill('input[name="email"]', `dylan3+${run}@school.test`);
await page.selectOption('select[name="role"]', "approver");
await page.click('button:has-text("Invite")');
await page.waitForSelector(`text=dylan3+${run}@school.test`);
await shot("06-team");
const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 860 } });
const p2 = await ctx2.newPage();
await login(p2, "Dylan", `dylan3+${run}@school.test`);
await p2.goto(`${wsUrl}/t/2`);
await page.goto(`${wsUrl}/t/2`);
await page.waitForTimeout(2500);
const presence = await page.locator('[title^="Also here"]').count();
log("presence badge visible:", presence > 0);

// Approve the plan (as builder-admin), watch build → in review.
await page.click('button:has-text("Approve option A & build")');
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
log("built, in review");
await page.waitForTimeout(3000);
await page.getByRole("button", { name: "Review", exact: true }).click();
await page.waitForSelector("text=Merge readiness");
await page.waitForSelector("text=README.md", { timeout: 20000 });
await shot("07-review");
await page.getByRole("button", { name: "Preview", exact: true }).click();
await page.waitForTimeout(2000);
await shot("08-preview");
const pv = await page.locator("iframe").getAttribute("src");
const pr = await fetch(pv).catch(() => null);
log("preview", pv, "responds:", pr?.status, (await pr?.text())?.includes("Invoices"));

// Steer: ask for a change; a new build run starts.
await page.fill('textarea[placeholder^="Ask for changes"]', "Also make the button teal.");
await page.keyboard.press("Enter");
await page.waitForSelector("text=Also make the button teal.", { timeout: 10000 });
// The second user should see it live without reloading.
await p2.waitForSelector("text=Also make the button teal.", { timeout: 15000 });
log("message appeared live for second user");
await page.waitForFunction(() => document.body.innerText.match(/Builder/g)?.length >= 2, null, { timeout: 120000 });
log("second build run picked up the request");

// Screenshots tab
await page.waitForTimeout(25000);
await page.reload();
await page.getByRole("button", { name: "Proof", exact: true }).click();
await page.waitForTimeout(1500);
const imgs = await page.locator("figure img").count();
log("QA screenshots:", imgs);
await shot("09-screenshots");

// Board, inbox, plans, skills, memory, health, audit, settings all render.
for (const [path, file, expect] of [
  ["/tasks", "10-board", "In review"], ["/guides", "10a-guides", "Ship your first change"], ["/inbox", "11-inbox", "Inbox"], ["/plans?f=all", "12-plans", "Plans"],
  ["/skills", "13-skills", "Skills"], ["/memory", "14-memory", "Memory"], ["/health", "15-health", "Health"],
  ["/audit", "16-audit", "plan.approved"], ["/automations", "16a-automations", "No automations yet"], ["/settings?tab=rules", "16b-rules", "Require a passing review"], ["/settings?tab=models", "17-models", "Bring your own keys"],
  ["/settings?tab=repos", "18-repos", "Connect a repository"], ["/settings?tab=integrations", "19-integrations", "Slack"],
]) {
  await page.goto(`${wsUrl}${path}`);
  await page.waitForSelector(`text=${expect}`, { timeout: 15000 });
  await shot(file);
}
log("all pages render");

// Role gating: Dylan (approver) can't edit settings; a builder can't merge (checked server-side).
await p2.goto(`${wsUrl}/settings`);
log("approver sees settings disabled:", await p2.locator("text=Only admins can change settings").count() > 0);

// Mobile
const m = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await ctx.storageState() });
const mp = await m.newPage();
await mp.goto(`${wsUrl}/t/2`);
await mp.waitForTimeout(1500);
await mp.screenshot({ path: `${OUT}20-mobile-task.png` });
await mp.goto(`${wsUrl}/tasks`);
await mp.screenshot({ path: `${OUT}21-mobile-board.png` });

log("console/page errors:", errors.length ? JSON.stringify(errors.map((e) => e.slice(0, 300))) : "none");
await browser.close();
