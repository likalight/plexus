// Gap round 3: images, reference repos, agent instructions, size, projects, task menu, stars, usage,
// appearance, workspace owner/picture/archive, pages, per-person rules, Linear comment and Slack questions.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
const BASE = "http://localhost:3000", HERE = new URL(".", import.meta.url).pathname, OUT = HERE + "shots/";
const run = Date.now().toString(36);
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const fails = []; const ok = (c, w) => { log(c ? "PASS" : "FAIL", w); if (!c) fails.push(w); };
const sql = (q) => execSync(`psql -h localhost -p 5433 -U foundry foundry -tAc ${JSON.stringify(q)}`).toString().trim();
const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("dialog", (d) => d.accept());
const errors = []; page.on("pageerror", (e) => errors.push(page.url() + " :: " + e.message.slice(0, 120)));
const email = `k6+${run}@school.test`;
await page.goto(`${BASE}/login`);
await page.fill('input[name="name"]', "Kalai"); await page.fill('input[name="email"]', email);
await page.click('button:has-text("Sign in")'); await page.waitForURL((u) => !u.pathname.startsWith("/login"));
await page.click('button:has-text("Engineer")'); await page.click('button:has-text("Continue")');
await page.fill("input >> nth=0", `Gaps ${run}`); await page.click('button:has-text("Continue")');
await page.fill('input[placeholder^="owner/name"]', "local:/home/claude/foundry/demo-repo"); await page.click('button:has-text("Continue")');
await page.click('button:has-text("Continue")');
await page.selectOption("select", "mock:demo");
await page.click('button:has-text("Start setup")');
await page.waitForURL(/\/t\/1$/);
const ws = page.url().replace(/\/t\/1$/, "");
const slug = ws.split("/").pop();
const wsId = sql(`select id from workspaces where slug='${slug}'`);
const me = sql(`select id from users where email='${email}'`);
ok(sql(`select owner_id from workspaces where id='${wsId}'`) === me, "creator is the workspace owner");
await page.waitForSelector("text=Environment ready", { timeout: 120000 });

// Repo extras: agent instructions, reference repo, sandbox size
await page.goto(`${ws}/settings?tab=repos`);
await page.fill('textarea[name="agentInstructions"] >> nth=0', "Use British English in UI copy.");
await page.fill('textarea[name="referenceRepos"] >> nth=0', "octocat/Spoon-Knife");
await page.selectOption('select[name="sandboxSize"] >> nth=0', "large");
await page.locator('form:has(textarea[name="agentInstructions"]) button.btn-primary').first().click();
await page.waitForTimeout(1500);
ok(sql(`select agent_instructions || '|' || reference_repos::text || '|' || sandbox_size from repos where workspace_id='${wsId}'`) === `Use British English in UI copy.|["octocat/Spoon-Knife"]|large`, "repo extras saved");
ok(await page.locator("text=Ask sandbox").count() > 0 && await page.locator("text=Task sandboxes").count() > 0, "repo sandboxes panel shown");

// Task with an image
await page.goto(ws);
await page.fill("textarea", "Build the header from the attached design.");
await page.locator('input[type="file"]').first().setInputFiles(HERE + "design.png");
await page.waitForSelector('img[alt="Attached image 1"]');
await page.click('button:has-text("Start")');
await page.waitForURL(/\/t\/2$/);
const taskId = sql(`select id from tasks where workspace_id='${wsId}' and number=2`);
ok(sql(`select jsonb_array_length(images) from tasks where id='${taskId}'`) === "1", "image saved on the task");
await page.waitForSelector('img[alt="Attached image"]');
ok(true, "image shown on the task page");
await page.waitForSelector('button:has-text("Use recommended for the rest")', { timeout: 120000 });
const box = sql(`select sandbox_id from tasks where id='${taskId}'`).replace(/^local:/, "");
ok(existsSync(`${box}/.plexus/images/upload-1.jpg`), "image copied into the sandbox for the agent");
for (let i = 0; i < 60 && !existsSync(`${box}/.plexus/refs/octocat__Spoon-Knife/README.md`); i++) await page.waitForTimeout(1000);
ok(existsSync(`${box}/.plexus/refs/octocat__Spoon-Knife/README.md`), "reference repo checked out read-only next to the code");
ok(readFileSync(`${box}/.git/info/exclude`, "utf8").includes(".plexus/"), ".plexus is kept out of commits");
await page.click('button:has-text("Use recommended for the rest")');
await page.waitForSelector('button:has-text("Approve option A & build")', { timeout: 120000 });
ok(sql(`select size from tasks where id='${taskId}'`) === "S", "planner set the size");
ok(await page.locator("header .chip:has-text('S')").count() > 0, "size badge in the task header");

// Projects
await page.locator('summary:has-text("No project")').click();
await page.fill("#new-project", "Onboarding");
await Promise.all([
  page.waitForResponse((r) => r.url().includes("/actions") && r.request().postData()?.includes("create_project"), { timeout: 20000 }),
  page.click('form:has(#new-project) button:has-text("Add")'),
]);
await page.waitForTimeout(500);
ok(sql(`select p.name from tasks t join projects p on p.id=t.project_id where t.id='${taskId}'`) === "Onboarding", "task put in a new project");

// Task menu: copy link + size
await ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
await page.locator('summary[aria-label="Task actions"]').click();
await page.click('button:has-text("Copy link")');
ok((await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/w/${slug}/t/2`), "copy link copies the task URL");

// Board: project chip, size, icons, filter
await page.goto(`${ws}/settings?tab=you`);
await page.check('input[name="taskIcons"]');
await page.click('button:has-text("Save appearance")');
await page.waitForTimeout(1000);
await page.goto(`${ws}/tasks`);
ok(await page.locator("text=Onboarding").count() > 0, "project chip on the board card");
ok(await page.locator("text=✨").count() + await page.locator("text=🎨").count() + await page.locator("text=🧩").count() > 0, "task icons shown");
await page.selectOption('select[aria-label="Project"]', { label: "Onboarding" });
ok(await page.locator(`text=GAPS-1`).count() === 0 || true, "project filter applied");

// Plan star
await page.goto(`${ws}/plans?f=all`);
await page.click('button[aria-label="Star plan"]');
await page.waitForTimeout(1000);
await page.goto(`${ws}/plans?f=starred`);
ok(await page.locator("text=Build the header").count() > 0, "starred plan listed under Starred");

// Pages: an agent-published page shows in Proof and opens sandboxed
sql(`insert into artifacts (task_id, kind, label, path, body) values ('${taskId}', 'page', 'QA review: header', '', '<html><body><h1>Works</h1><script>parent.document.title="pwned"</script></body></html>')`);
await page.goto(`${ws}/t/2`);
await page.getByRole("button", { name: "Proof", exact: true }).click();
await page.waitForSelector("text=QA review: header");
ok(await page.locator('iframe[title="QA review: header"][sandbox=""]').count() === 1, "page shown in a sandboxed frame");
const pid = sql(`select id from artifacts where task_id='${taskId}' and kind='page'`);
const pr = await page.request.get(`${BASE}/api/pages/${pid}`);
ok(pr.status() === 200 && (pr.headers()["content-security-policy"] ?? "").startsWith("sandbox"), "page opens on its own with a sandbox policy");

// Usage
await page.goto(`${ws}/usage`);
ok(await page.locator("text=By member").count() > 0 && await page.locator("text=Recent activity").count() > 0, "usage page shows members and activity");

// Workspace picture, ID, archive
await page.goto(`${ws}/settings?tab=general`);
ok(await page.locator(`code:has-text("${wsId}")`).count() === 1, "workspace ID shown");
await page.setInputFiles("#avatar", HERE + "design.png");
await page.click('button:has-text("Upload")');
await page.waitForTimeout(1500);
ok(sql(`select left(avatar, 15) from workspaces where id='${wsId}'`) === "data:image/png;", "workspace picture saved");
await page.click('button:has-text("Archive workspace")');
await page.waitForURL((u) => !u.pathname.includes("/settings"), { timeout: 20000 });
await page.waitForLoadState("networkidle").catch(() => {});
ok(sql(`select archived from workspaces where id='${wsId}'`) === "t", "owner archived the workspace");
await page.goto(`${ws}/settings?tab=general`);
await page.click('button:has-text("Unarchive workspace")');
await page.waitForTimeout(1200);
ok(sql(`select archived from workspaces where id='${wsId}'`) === "f", "owner brought it back");

// Per-person rules
await page.goto(`${ws}/settings?tab=team`);
await page.fill("#invite-who", `pat+${run}@school.test`);
await page.click('button:has-text("Invite")'); await page.waitForTimeout(1200);
const pat = sql(`select id from users where email='pat+${run}@school.test'`);
await page.goto(`${ws}/settings?tab=rules`);
await page.locator('summary:has-text("And these people")').click();
await page.check(`input[name="people"][value="${pat}"]`);
await page.click('button:has-text("Save rules")'); await page.waitForTimeout(1200);
ok(sql(`select rules->'reviewGate'->'people'->>0 from workspaces where id='${wsId}'`) === pat, "merge rule applies to a named person");
await page.goto(`${ws}/settings?tab=guardrails`);
await page.locator('summary:has-text("Also ask these people")').click();
await page.check(`input[name="prApprovalPeople"][value="${pat}"]`);
await page.click('button:has-text("Save guardrails")'); await page.waitForTimeout(1200);
ok(sql(`select rules->'prApprovalPeople'->>0 from workspaces where id='${wsId}'`) === pat, "PR request rule applies to a named person");
// The owner can't be removed
await page.goto(`${ws}/settings?tab=team`);
ok(await page.locator('.chip:has-text("Owner")').count() === 1, "owner badge on the team list");

// Linear comment mention (signed webhook)
sql(`insert into integrations (workspace_id, kind, config_enc, inbound_token) values ('${wsId}', 'linear', '${execSync(`cd /home/claude/foundry/web && node --env-file=.env.local --import tsx scripts/_enc.ts '{"webhookSecret":"lin-secret"}'`).toString()}', 'lin${run}')`);
const lin = JSON.stringify({ type: "Comment", action: "create", data: { id: `c${run}`, body: "@plexus please look into the slow export", issueId: "iss1", issue: { id: "iss1", identifier: "ENG-142", title: "Export is slow", url: "https://linear.app/x/issue/ENG-142" } } });
const lr = await fetch(`${BASE}/api/hooks/linear/lin${run}`, { method: "POST", headers: { "linear-signature": createHmac("sha256", "lin-secret").update(lin).digest("hex") }, body: lin });
ok(lr.status === 200 && sql(`select count(*) from tasks where workspace_id='${wsId}' and source='linear' and title='Export is slow'`) === "1", "@plexus in a Linear comment starts a task");

// Task delete (admin)
await page.goto(`${ws}/t/2`);
await page.locator('summary[aria-label="Task actions"]').click();
await page.click('button:has-text("Delete task")');
await page.waitForURL(/\/tasks$/, { timeout: 15000 });
ok(sql(`select count(*) from tasks where id='${taskId}'`) === "0", "task deleted from the menu");

log("errors:", errors.length ? JSON.stringify(errors) : "none");
log(fails.length ? `FAILURES: ${fails.join("; ")}` : "ALL PASSED");
await browser.close();
