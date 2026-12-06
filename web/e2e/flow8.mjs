// Support + product memory loop, billing webhook, plan limits UI, owner analytics.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
import { createHmac } from "node:crypto";
const BASE = "http://localhost:3000", HERE = new URL(".", import.meta.url).pathname, OUT = HERE + "shots/";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = []; const ok = (c, w) => { log(c ? "PASS" : "FAIL", w); if (!c) fails.push(w); };
const sql = (q) => execSync(`psql -h localhost -p 5433 -U foundry foundry -tAc ${JSON.stringify(q)}`).toString().trim();
const until = async (fn, ms = 120000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 1000)); } return false; };
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message.slice(0, 160)));
const email = `k8+${run}@school.test`;
await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai"); await page.fill('input[name="email"]', email);
await page.click('button:has-text("Sign in")'); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Engineer")'); await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Help ${run}`); await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', "local:/home/claude/foundry/demo-repo"); await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/);
const ws = page.url().replace(/\/t\/1$/, "");
const slug = ws.split("/").pop();
const wsId = sql(`select id from workspaces where slug='${slug}'`);
await page.waitForSelector("text=Environment ready", { timeout: 120000 });

// Settings → Support gives the public addresses
await page.goto(`${ws}/settings?tab=support`);
const helpUrl = (await page.locator("code", { hasText: "/help/" }).first().innerText()).trim();
const token = helpUrl.split("/help/")[1];
ok(/^[a-f0-9]{32}$/.test(token), "support settings show the help page link");
ok(await page.locator("code", { hasText: "/email" }).count() > 0, "inbound email address shown");

// 1. A customer asks on the public help page (no login)
const cust = await (await browser.newContext()).newPage();
await cust.goto(`${BASE}/help/${token}`);
await cust.fill('input[name="name"]', "Ana Lim"); await cust.fill('input[name="email"]', "ana@acme.example"); await cust.fill('input[name="org"]', "Acme Co");
await cust.fill('input[name="subject"]', "Can I export invoices in EUR?");
await cust.fill('textarea[name="body"]', "Our finance team is in Berlin. When we export invoices, can the totals be in EUR?");
await cust.click('button:has-text("Send")');
await cust.waitForURL(/\/help\/[a-f0-9]+\/t\/[a-f0-9]+$/);
const custThread = cust.url();
ok(await cust.locator("text=SUP-1").count() > 0, "customer gets a private thread link");
const t1 = sql(`select id from tickets where workspace_id='${wsId}' and number=1`);
ok(await until(() => sql(`select status from tickets where id='${t1}'`) === "new" && sql(`select investigation is not null from tickets where id='${t1}'`) === "t", 120000), "no memory yet: an agent investigated");
ok(sql(`select investigation->>'verdict' from tickets where id='${t1}'`) === "answered", "investigation found the answer");
ok(sql(`select coalesce(draft_reply,'') from tickets where id='${t1}'`).length > 20, "reply drafted for support");
ok(sql(`select count(*) from tasks where workspace_id='${wsId}' and kind='support'`) === "1", "investigation ran as a hidden thread");

// The board and Home don't show the hidden investigation
await page.goto(`${ws}/tasks`);
ok(await page.locator("text=SUP-1:").count() === 0, "investigation thread not on the board");

// 2. Support sends the reply and saves the answer to memory
await page.goto(`${ws}/support?t=1`);
await page.waitForSelector("text=Answered from the code");
await page.screenshot({ path: OUT + "80-support-investigated.png", fullPage: true });
ok(await page.locator('input[name="saveToMemory"]').isChecked(), "save-to-memory offered and on");
await page.click('button:has-text("Send reply")');
await until(() => sql(`select status from tickets where id='${t1}'`) === "waiting", 15000);
ok(sql(`select delivered from ticket_messages where ticket_id='${t1}' and author='team'`) === "widget", "reply delivered to the customer's link");
ok(sql(`select count(*) from answers where workspace_id='${wsId}' and status='verified'`) === "1", "answer saved to product memory");
await cust.goto(custThread);
ok(await cust.locator(`text=supported`).count() > 0, "customer sees the reply");

// 3. The next customer asks the same thing via the API: memory answers it, no investigation
const api = await (await fetch(`${BASE}/api/support/${token}/tickets`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ subject: "Export invoices in EUR?", body: "Can we export our invoices in EUR currency?", name: "Tom Reyes", email: "tom@lumen.example" }) })).json();
ok(api.ticket === "SUP-2" && api.url.includes("/help/"), "ticket API returns the ticket and link");
const t2 = sql(`select id from tickets where workspace_id='${wsId}' and number=2`);
ok(await until(() => sql(`select coalesce(triage_status,'') from tickets where id='${t2}'`) === "done", 60000), "second ticket triaged");
ok(sql(`select (triage->>'answerId') is not null from tickets where id='${t2}'`) === "t", "matched the memory answer");
ok(sql(`select investigation_task_id is null from tickets where id='${t2}'`) === "t", "no investigation needed");
await page.goto(`${ws}/support?t=2`);
await page.waitForSelector("text=FROM PRODUCT MEMORY");
await page.screenshot({ path: OUT + "81-memory-match.png", fullPage: true });
await page.click('button:has-text("Send and solve")');
await until(() => sql(`select status from tickets where id='${t2}'`) === "solved", 15000);
ok(sql(`select uses from answers where workspace_id='${wsId}'`) === "1", "answer use counted");

// 4. A bug by email → investigate → escalate → build → merge → loop closes
const email1 = await (await fetch(`${BASE}/api/support/${token}/email`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ From: "Ben Ortiz <ben@fernway.example>", Subject: "Export button greyed out on Safari", TextBody: "Since yesterday the Export button doesn't work in Safari. Chrome works.\n\nOn Mon, someone wrote:\n> old stuff", MessageID: "<m1@fernway>" }) })).json();
ok(email1.ticket === "SUP-3", "inbound email opened a ticket");
const t3 = sql(`select id from tickets where workspace_id='${wsId}' and number=3`);
ok(!sql(`select body from ticket_messages where ticket_id='${t3}' limit 1`).includes("old stuff"), "quoted history stripped");
ok(await until(() => sql(`select coalesce(investigation->>'verdict','') from tickets where id='${t3}'`) === "bug", 120000), "investigation reproduced a bug");
// A duplicate arrives
await fetch(`${BASE}/api/support/${token}/email`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ From: "Priya <priya@northwind.example>", Subject: "Export button greyed out in Safari", TextBody: "Export is greyed out for us in Safari too." }) });
await page.goto(`${ws}/support?t=3`);
await page.waitForSelector("text=Bug reproduced");
await page.click('button:has-text("Escalate to engineering")');
ok(await until(() => sql(`select coalesce(task_id::text,'') from tickets where id='${t3}'`) !== "", 15000), "escalated to a task");
const taskId = sql(`select task_id from tickets where id='${t3}'`);
ok(sql(`select kind||'|'||source from tasks where id='${taskId}'`) === "change|support", "task created from support");
ok(sql(`select description from tasks where id='${taskId}'`).includes("Steps to reproduce"), "task carries the reproduction");
const t4 = sql(`select id from tickets where workspace_id='${wsId}' and number=4`);
ok(await until(() => sql(`select coalesce(duplicate_of_id::text,'') from tickets where id='${t4}'`) === t3, 90000), "duplicate linked by triage");
ok(sql(`select coalesce(task_id::text,'') from tickets where id='${t4}'`) === taskId, "duplicate follows the same fix");
await page.screenshot({ path: OUT + "82-escalated.png", fullPage: true });

const taskN = sql(`select number from tasks where id='${taskId}'`);
await page.goto(`${ws}/t/${taskN}`);
await page.click('button:has-text("Use recommended for the rest")', { timeout: 120000 });
await page.click('button:has-text("Approve option A & build")', { timeout: 120000 });
await page.locator("header").getByText("In review", { exact: true }).waitFor({ timeout: 180000 });
await until(() => sql(`select count(*) from agent_runs where task_id='${taskId}' and status in ('queued','running')`) === "0", 120000);
const before = sql(`select count(*) from answers where workspace_id='${wsId}'`);
const acc = await page.evaluate(async (id) => (await fetch(`/api/tasks/${id}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "accept_local" }) })).status, taskId);
ok(acc === 200, "change accepted (merged)");
ok(await until(() => sql(`select status from tickets where id='${t3}'`) === "new" && sql(`select coalesce(draft_reply,'') from tickets where id='${t3}'`).toLowerCase().includes("fixed"), 20000), "fixed reply drafted after merge");
ok(sql(`select coalesce(draft_reply,'') from tickets where id='${t4}'`).toLowerCase().includes("fixed"), "duplicate gets a fixed reply too");
ok(Number(sql(`select count(*) from answers where workspace_id='${wsId}'`)) === Number(before) + 1, "memory learned the fix");
ok(sql(`select sources::text from answers where workspace_id='${wsId}' order by created_at desc limit 1`).includes("SUP-3"), "new answer cites the ticket");
log("answers:", sql(`select status||':'||depends_on::text from answers where workspace_id='${wsId}' order by created_at`).replace(/\n/g, " | "));
const firstAns = sql(`select id from answers where workspace_id='${wsId}' order by created_at limit 1`);
const touched = sql(`select depends_on ? 'README.md' from answers where id='${firstAns}'`) === "t";
if (touched) {
  ok(["stale", "checking", "verified"].includes(sql(`select status from answers where id='${firstAns}'`)), "touched answer sent for re-check");
  ok(await until(() => sql(`select status from answers where id='${firstAns}'`) === "verified" && sql(`select count(*) from tasks where workspace_id='${wsId}' and kind='memory' and status='done'`) === "1", 90000), "re-check confirmed it against the code");
}
await page.goto(`${ws}/memory`);
await page.screenshot({ path: OUT + "83-memory.png", fullPage: true });
ok(await page.locator("text=Product memory").count() > 0, "memory page renders");
await page.goto(`${ws}/memory?q=EUR+invoices`);
ok(await page.locator("text=Yes, this is supported.").count() > 0, "memory search finds the answer");

// 5. Customer follow-up by email joins the ticket
await fetch(`${BASE}/api/support/${token}/email`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ From: "ben@fernway.example", Subject: "Re: Export button greyed out on Safari [SUP-3]", TextBody: "Thanks, it works now!" }) });
ok(sql(`select count(*) from ticket_messages where ticket_id='${t3}' and author='customer'`) === "2", "email reply joined the ticket");

// 6. Ask answers can be saved to memory
await page.goto(ws);
const askId = await page.evaluate(async (s) => (await (await fetch(`/api/w/${s}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: "Where is the main page?", mode: "ask", model: "mock:demo" }) })).json()).number, slug);
await page.goto(`${ws}/t/${askId}`);
await page.click('button:has-text("Save to memory")', { timeout: 60000 });
await page.waitForSelector('button:has-text("Saved to memory")');
ok(sql(`select count(*) from answers where workspace_id='${wsId}' and sources::text like '%Ask:%'`) === "1", "Ask answer saved to memory");

// 7. Support page numbers, sidebar
await page.goto(`${ws}/support`);
ok(await page.locator("text=answered without an engineer").count() > 0, "support numbers shown");
ok(await page.locator('nav a:has-text("Support")').count() > 0, "Support in the sidebar");

// 8. Billing: tab renders, signed webhook upgrades, bad signature rejected
await page.goto(`${ws}/settings?tab=billing`);
ok(await page.locator("text=Plan and billing").count() > 0, "billing tab renders");
const ev = JSON.stringify({ type: "checkout.session.completed", data: { object: { client_reference_id: wsId, customer: "cus_test", subscription: "sub_test", metadata: { workspace_id: wsId } } } });
const ts = Math.floor(Date.now() / 1000);
const sig = createHmac("sha256", "whsec_test").update(`${ts}.${ev}`).digest("hex");
const bad = await fetch(`${BASE}/api/billing/webhook`, { method: "POST", body: ev, headers: { "stripe-signature": `t=${ts},v1=${"0".repeat(64)}` } });
ok(bad.status === 400, "forged webhook rejected");
const good = await fetch(`${BASE}/api/billing/webhook`, { method: "POST", body: ev, headers: { "stripe-signature": `t=${ts},v1=${sig}` } });
ok(good.status === 200 && sql(`select plan||'|'||stripe_customer_id from workspaces where id='${wsId}'`) === "pro|cus_test", "signed webhook upgrades the workspace");
const del = JSON.stringify({ type: "customer.subscription.deleted", data: { object: { id: "sub_test", status: "canceled", metadata: { workspace_id: wsId } } } });
const sig2 = createHmac("sha256", "whsec_test").update(`${ts}.${del}`).digest("hex");
await fetch(`${BASE}/api/billing/webhook`, { method: "POST", body: del, headers: { "stripe-signature": `t=${ts},v1=${sig2}` } });
ok(sql(`select plan from workspaces where id='${wsId}'`) === "free", "cancelled subscription drops to free");

// 9. Owner analytics: hidden from others, shown to owners
const r404 = await page.goto(`${BASE}/admin`);
ok(r404.status() === 404, "analytics hidden from non-owners");
const own = await (await browser.newContext()).newPage();
await own.goto(`${BASE}/login`);
await own.fill('input[name="name"]', "Owner"); await own.fill('input[name="email"]', "owner@plexus.test");
await own.click('button:has-text("Sign in")'); await own.waitForURL((u) => !u.pathname.startsWith("/login"));
await own.goto(`${BASE}/admin`);
ok(await own.locator("text=Owner analytics").count() > 0, "owner sees analytics");
await own.screenshot({ path: OUT + "84-admin.png", fullPage: true });

ok(errors.length === 0, `no page errors ${errors.join(" | ")}`);
await browser.close();
log(fails.length ? `FAILED: ${fails.join("; ")}` : "ALL PASSED");
process.exit(fails.length ? 1 : 0);
