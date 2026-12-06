import { eventKey } from "@/lib/event";
import { addTouched, othersOnFile, teammatesNote } from "@/lib/awareness";
import { HIVE_TOOL, hiveInbox, hiveOn, lastLane, postHive, splitWork } from "@/lib/hive";
import { agentName, hiveNames } from "@/lib/agent-meta";
import { APPROVAL_TIMEOUT_MS, asEffort, asMode, needsApproval, requestApproval, waitForDecision } from "@/lib/approvals";
import { diffFiles } from "@/lib/support";
import { and, asc, eq, isNull, isNotNull, gt, desc, sql } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import { chat, splitModel, type Block, type Msg, type Tool } from "@/lib/llm";
import { decrypt, decryptJson } from "@/lib/crypto";
import * as sbx from "@/lib/sandbox";
import { authUrl, commentOnChange, parseRepoInput, remoteFor, repoToken } from "@/lib/githost";
import { readTaskImage } from "@/lib/uploads";
import { PAGE_GUIDE, savePage } from "@/lib/pages";
import { actionable, AUTO_LIMIT, followUpText, sendFollowUp } from "@/lib/followups";
import { audit } from "@/lib/audit";
import { mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { put } from "@vercel/blob";
import { cliLoop, isCliModel, Yield } from "@/lib/engines";
import * as capture from "@/lib/capture";
import { skillsFor } from "@/lib/builtin-skills";
import { isAuto, route } from "@/lib/routing";
import { finishInvestigation, finishRecheck, memoryForPrompt } from "@/lib/support";

type Run = typeof t.agentRuns.$inferSelect;
type Task = typeof t.tasks.$inferSelect;

export const MAX_TURNS = { plan: 25, build: 60, review: 15, qa: 1, setup: 50, verify: 30, ask: 25, snapshot: 1 } as const;

const tool = (name: string, description: string, props: Record<string, unknown>, required: string[]): Tool =>
  ({ name, description, input_schema: { type: "object", properties: props, required } });

export const READ_TOOLS: Tool[] = [
  tool("list_files", "List files under a path (git-tracked plus new files), max 400 entries.", { path: { type: "string" } }, ["path"]),
  tool("read_file", "Read a text file from the repo.", { path: { type: "string" } }, ["path"]),
  tool("search", "Search the repo with a regex (ripgrep/grep). Returns matching lines with paths.", { pattern: { type: "string" }, path: { type: "string" } }, ["pattern"]),
];
const PAGE_TOOL = tool("publish_page", `Attach a self-contained HTML report to the task. ${PAGE_GUIDE}`, {
  title: { type: "string", description: "Short title, e.g. 'QA review: invoice export'." },
  html: { type: "string", description: "The full HTML document." },
}, ["title", "html"]);
export const WRITE_TOOLS: Tool[] = [
  tool("write_file", "Create or overwrite a file with full content.", { path: { type: "string" }, content: { type: "string" } }, ["path", "content"]),
  tool("edit_file", "Replace one exact, unique occurrence of old_text with new_text in a file.", { path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" } }, ["path", "old_text", "new_text"]),
  tool("run", "Run a shell command in the repo root (bash). 120s limit. Use for installs, builds, tests, linters.", { cmd: { type: "string" } }, ["cmd"]),
  tool("finish", "Call when the change is complete and verified. Summarise what changed for the team, and prove the logic with flow charts.", {
    summary: { type: "string" },
    flows: { type: "array", description: "One Mermaid flowchart per code path this change adds or alters (max 4). Show how it runs now; mark new nodes with :::added, changed with :::changed, removed with :::removed.", items: { type: "object", properties: {
      title: { type: "string" },
      mermaid: { type: "string", description: "Mermaid source starting with 'flowchart TD'. Plain node labels, no HTML." },
      proof: { type: "string", description: "The tests or runtime evidence that exercise this path, or 'No proof yet' with what would prove it." },
    }, required: ["title", "mermaid", "proof"] } },
  }, ["summary"]),
];
const PLAN_TOOL = tool("submit_plan", "Submit the implementation plan with its brief. Give 2-3 variants when there are real design choices.", {
  title: { type: "string", description: "A clear name for the change, e.g. 'Export filtered invoices as CSV'." },
  context: { type: "string", description: "What the app is and how this part works today, in plain language for non-engineers." },
  motivation: { type: "string", description: "Who is affected and why the change matters." },
  grounding: { type: "array", description: "The existing files the plan is anchored to.", items: { type: "object", properties: { path: { type: "string" }, note: { type: "string", description: "What this file does and why it matters here." } }, required: ["path", "note"] } },
  constraints: { type: "array", items: { type: "string" }, description: "Rules the change must respect: conventions, AGENTS.md rules, dependencies, guards." },
  plan_md: { type: "string", description: "Markdown plan: steps, risks, how to verify." },
  variants: { type: "array", items: { type: "object", properties: { title: { type: "string" }, summary: { type: "string" } }, required: ["title", "summary"] } },
  size: { type: "string", enum: ["S", "M", "L", "XL"], description: "Rough size: S = a few lines in one file, M = a few files, L = a feature across layers, XL = several days or risky." },
}, ["plan_md"]);
const RUN_TOOL = WRITE_TOOLS.find((x) => x.name === "run")!;
const FINISH_TOOL = WRITE_TOOLS.find((x) => x.name === "finish")!;
const SETUP_TOOL = tool("submit_setup", "Submit the environment setup once setup and the main flow work from the repo root.", {
  brief_md: { type: "string", description: "Findings brief in markdown with sections: What the app is, Topology, Runtime and dependencies, Main flow, Data and safety boundaries, External services, Unknowns, Estimates." },
  setup_command: { type: "string", description: "Idempotent shell command(s) that install everything from a fresh checkout." },
  test_command: { type: "string", description: "Command that proves the app works (tests, build, or a smoke run). Empty if none." },
  dev_command: { type: "string", description: "Command that starts the preview server on $PORT bound to 0.0.0.0. Empty if the app has no web preview." },
  has_preview: { type: "boolean" },
}, ["brief_md", "setup_command", "has_preview"]);
const VERIFY_TOOL = tool("submit_verification", "Submit independent verification results.", {
  passed: { type: "boolean" },
  checks: { type: "array", items: { type: "object", properties: { name: { type: "string" }, ok: { type: "boolean" }, detail: { type: "string" } }, required: ["name", "ok"] } },
  summary: { type: "string" },
}, ["passed", "checks", "summary"]);
const ASK_TOOL = tool("ask_questions", "Ask the team up to 6 multiple-choice questions when real decisions are ambiguous. Route each to the discipline that owns the answer: product (scope, users, priorities), design (layout, copy, interaction), engineering (data, architecture, risk). Use at most once per task; skip it when the request is clear.", {
  questions: { type: "array", items: { type: "object", properties: {
    area: { type: "string", enum: ["product", "design", "engineering"] },
    title: { type: "string", description: "Short heading, e.g. 'Who is this mainly for'." },
    prompt: { type: "string", description: "The question and why the answer changes the plan." },
    options: { type: "array", items: { type: "object", properties: {
      label: { type: "string" }, detail: { type: "string" }, recommended: { type: "boolean" } }, required: ["label"] } },
  }, required: ["area", "title", "prompt", "options"] } },
}, ["questions"]);
const REVIEW_TOOL = tool("submit_review", "Submit the review with one entry per finding, worst first.", {
  score: { type: "integer", description: "Merge readiness 0-100." },
  findings: { type: "array", items: { type: "object", properties: {
    severity: { type: "string", enum: ["critical", "high", "medium", "low"], description: "critical: data loss, security hole or broken main flow. high: a bug users will hit or a missed requirement. medium: edge case or maintainability risk. low: style or nit." },
    title: { type: "string" }, detail: { type: "string" }, file: { type: "string" },
  }, required: ["severity", "title"] } },
  notes: { type: "string", description: "Short markdown summary for the team." },
  criteria: { type: "array", description: "Only when the task has a shared goal with acceptance criteria: one verdict per criterion, by its number.", items: { type: "object", properties: {
    index: { type: "integer", description: "The criterion's number, from 1." }, met: { type: "boolean" }, evidence: { type: "string", description: "What in the diff or tests shows it." },
  }, required: ["index", "met"] } },
}, ["score", "findings"]);

const ANSWER_TOOL = tool("answer", "Answer the teammate's question about this codebase.", {
  answer_md: { type: "string", description: "The answer in markdown, plain language first. Say what you checked and what you're unsure of." },
  sources: { type: "array", description: "Files the answer is based on.", items: { type: "object", properties: { path: { type: "string" }, note: { type: "string" } }, required: ["path"] } },
  follow_ups: { type: "array", items: { type: "string" }, description: "Up to 3 short follow-up questions or tasks the teammate might want next." },
}, ["answer_md"]);

const INVESTIGATE_TOOL = tool("submit_investigation", "Report what you found about the support ticket.", {
  verdict: { type: "string", enum: ["answered", "bug", "feature", "needs_info"], description: "answered = the product already does this and you can explain how; bug = it should work and doesn't; feature = it isn't supported; needs_info = you need more from the customer." },
  customer_reply: { type: "string", description: "A short, friendly reply to the customer. Plain language. No code, file names, internal names or speculation. For a bug: acknowledge it, give a workaround if there is one, say engineering has it." },
  engineering: { type: "string", description: "For engineers: what's happening and why, with file paths and the line or condition at fault when you found it." },
  repro_steps: { type: "array", items: { type: "string" }, description: "Steps that reproduce the problem, if it's a bug." },
  files: { type: "array", items: { type: "string" }, description: "Repo files involved." },
  severity: { type: "string", enum: ["low", "medium", "high", "critical"] },
  memory_answer: { type: "object", description: "When verdict is answered: the reusable fact, so the next customer gets it instantly.", properties: {
    question: { type: "string", description: "The question, phrased generally." }, answer: { type: "string", description: "The answer in one or two plain sentences." },
    depends_on: { type: "array", items: { type: "string" }, description: "Files the answer depends on." } } },
}, ["verdict", "customer_reply", "engineering"]);

const CONFIRM_TOOL = tool("confirm_answer", "Say whether the answer is still true in today's code.", {
  still_true: { type: "boolean" },
  answer: { type: "string", description: "If it's no longer true: the corrected answer, in one or two plain sentences." },
  depends_on: { type: "array", items: { type: "string" }, description: "Files the (corrected) answer depends on now." },
  note: { type: "string", description: "One sentence on what you checked." },
}, ["still_true"]);

/** Stop a task's agents once its runs have used the workspace's token budget. */
async function enforceCap(run: Run, ws: typeof t.workspaces.$inferSelect) {
  const cap = ws.rules?.tokenCap;
  if (!cap) return;
  const rows = await db.select({ i: t.agentRuns.inputTokens, o: t.agentRuns.outputTokens }).from(t.agentRuns).where(eq(t.agentRuns.taskId, run.taskId));
  const used = rows.reduce((a, r) => a + r.i + r.o, 0);
  if (used > cap) throw new Error(`Spend cap reached: this task's agents used ${used.toLocaleString()} of ${cap.toLocaleString()} tokens. An admin can raise the cap in Settings → Guardrails.`);
}

async function step(run: Run, kind: string, summary: string, detail?: string, ok = true) {
  if (run.id.startsWith("eval:")) return; // eval replays leave no trace on the original task
  await db.insert(t.runSteps).values({ runId: run.id, taskId: run.taskId, kind, summary: summary.slice(0, 300), detail: detail?.slice(0, 20000), ok });
  await notifyTask(run.taskId, "step");
  // Every file edit, whoever made it (our tools, Claude Code, Codex), counts toward what this task touches.
  const m = kind === "edit" ? /^(?:Edited|Wrote) (.+)$/.exec(summary) : null;
  if (m && m[1] !== "a file") await noteTouched(run, m[1].replace(/^.*\/(?:sandbox|work|repo)\//, "")).catch(() => {});
}

async function agentSay(task: Task, body: string) {
  await db.insert(t.messages).values({ taskId: task.id, author: "agent", body });
  await notifyTask(task.id, "message");
}

async function setTask(id: string, v: Partial<Task>) {
  await db.update(t.tasks).set({ ...v, updatedAt: new Date() }).where(eq(t.tasks.id, id));
  await notifyTask(id, "task");
}

export async function apiKey(workspaceId: string, modelId: string) {
  const { provider } = splitModel(modelId);
  if (provider === "mock") return null;
  const [k] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, workspaceId), eq(t.modelKeys.provider, provider)));
  if (k) return decrypt(k.keyEnc);
  // At an event, fall back to the organisers' key (capped per workspace).
  return eventKey(workspaceId, provider);
}

export async function context(task: Task) {
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  const skills = await db.select().from(t.skills).where(eq(t.skills.workspaceId, ws.id));
  const memory = await db.select().from(t.memoryEntries).where(eq(t.memoryEntries.workspaceId, ws.id)).orderBy(desc(t.memoryEntries.createdAt)).limit(50);
  const [repo] = task.repoId ? await db.select().from(t.repos).where(eq(t.repos.id, task.repoId)) : [];
  // "/skill-name" anywhere in the request or discussion asks for that skill on this run, whatever its kind.
  const said = (await db.select({ body: t.messages.body }).from(t.messages).where(eq(t.messages.taskId, task.id))).map((m) => m.body).join("\n") + "\n" + task.description;
  const requested = [...new Set([...said.matchAll(/(?:^|\s)\/([a-z][a-z0-9-]{1,60})\b/g)].map((m) => m[1]))];
  // Verified product-memory answers relevant to this task, so agents build on what the team already knows.
  const answers = await memoryForPrompt(ws.id, `${task.title}\n${task.description}`).catch(() => "");
  return { ws, skills, memory, repo, requested, answers, taskKind: task.kind };
}

export function systemPrompt(kind: Run["kind"], ctx: Awaited<ReturnType<typeof context>>) {
  const reviewSkill = kind === "review" && ctx.ws.rules?.reviewGate?.skill ? ctx.skills.find((s) => s.name === ctx.ws.rules.reviewGate!.skill) : undefined;
  const role = {
    plan: "You are a senior engineer planning a change on a real production codebase for a cross-functional team (PMs, designers, engineers). Explore the repo with read-only tools, ground the plan in the actual files, then call submit_plan. Write for non-engineers too: plain language first, file paths second.",
    build: "You are a senior engineer implementing an approved plan in an isolated sandbox. Make focused changes that follow the repo's conventions. Verify with the repo's own build/lint/tests where available. Teammates may send messages mid-run: treat them as steering and adapt. Call finish when done, with a Mermaid flow chart for each code path you changed and what proves it works.",
    review: "You are a strict code reviewer. Read the diff and relevant files, check it against the request and plan, and call submit_review with a merge-readiness score and concrete notes.",
    setup: "You are the setup agent. Survey this repository from a fresh checkout and get it running: work out what the app is, its runtime and package manager, how to install it, its main flow, and whether it has a web UI to preview. Actually run the install and the main flow to prove they work. Do not modify tracked source files. Respect any AGENTS.md or contributing rules. Then call submit_setup with a findings brief and the exact commands. Dev servers must listen on $PORT and 0.0.0.0. If the repo is new or nearly empty (say, only a README), that is expected: a team is starting a project from scratch. Don't invent an app. Submit setup_command \"true\", no preview and no test command, and say in the brief that the first task should scaffold the app (for example a Next.js or Vite app whose dev server listens on $PORT); setup is re-run once there is code.",
    verify: "You are an independent verifier. Do not trust the setup agent's claims: replay its setup and test commands yourself from this fresh checkout with no inherited state, check the main flow, confirm the working tree is clean, and call submit_verification with one check per claim.",
    snapshot: "",
    ask: ctx.taskKind === "support"
      ? "You investigate a customer support ticket for this product, in a read-only copy of the code. Read the code the customer's problem touches, and where you can, reproduce it with commands (run the tests, call the code, start the app and request the page). Never modify anything. Decide whether it is answered by how the product already works, a bug, a missing feature, or needs more information from the customer. Then call submit_investigation with a reply for the customer (plain language, no code, file names or internal names) and a separate report for engineering."
      : ctx.taskKind === "memory"
      ? "You check whether an answer about how this product behaves is still true in today's code. Read the code it depends on and anything else you need, without modifying anything. Then call confirm_answer: still_true, or a corrected answer, and the files the answer depends on now."
      : "You answer a teammate's question about this codebase. Explore with read-only tools, ground every claim in the actual files, and never modify anything. Write for whoever asked: plain language first, file paths second. If the code doesn't settle it, say so. Check product memory below first: if a verified answer covers the question, use it and say so. Then call answer.",
    qa: "",
  }[kind];
  // Built-in skills for this kind of run, plus the team's (a team skill of the same name replaces a built-in).
  const skills = skillsFor(kind, ctx.skills, ctx.requested).map((s) => `### ${s.name}${ctx.requested.includes(s.name) ? " (the team asked for this one: follow it)" : ""}\n${s.bodyMd}`).join("\n\n");
  const memory = ctx.memory.map((m) => `- **${m.title}**: ${m.bodyMd}`).join("\n");
  return [
    role,
    reviewSkill && `## Required review checklist (/${reviewSkill.name}) — grade every finding against it\n${reviewSkill.bodyMd}`,
    skills && `## Team skills (follow these)\n${skills}`,
    memory && `## Team memory (decisions and conventions)\n${memory}`,
    ctx.answers,
    ctx.repo?.setupNotes && `## Repo notes\n${ctx.repo.setupNotes}`,
    ctx.repo?.agentInstructions?.trim() && `## Instructions from the team for this repo\n${ctx.repo.agentInstructions.trim()}`,
    ctx.repo?.referenceRepos?.length && `## Reference repos (read-only)\nThese are checked out next to the code under .plexus/refs/ for context: ${ctx.repo.referenceRepos.map((r) => `.plexus/refs/${refDir(r)} (${r})`).join(", ")}. Read them freely; never edit them. Only the main repo's changes ship.`,
    "Never print secrets. Never push, merge, or touch git remotes; the platform handles that.",
  ].filter(Boolean).join("\n\n");
}

const warned = new Map<string, Set<string>>();
/** Record a file this task changed, and flag it the first time it's one a teammate's task is also changing. */
async function noteTouched(run: Run, path: string) {
  if (run.id.startsWith("eval:")) return;
  await addTouched(run.taskId, [path]).catch(() => {});
  const seen = warned.get(run.id) ?? new Set<string>(); warned.set(run.id, seen);
  if (seen.has(path)) return;
  seen.add(path);
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, run.taskId));
  if (!task) return;
  const others = await othersOnFile(task, path).catch(() => []);
  if (!others.length) return;
  const [ws] = await db.select({ p: t.workspaces.taskPrefix }).from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  await step(run, "overlap", `Heads up: ${others.map((o) => `${ws?.p ?? "TASK"}-${o.number} (${o.owner})`).join(", ")} also ${others.length > 1 ? "change" : "changes"} ${path}`, undefined, false);
}

/** In Request and Allow modes, ask the team before an edit or command; returns a refusal to hand back to the agent, or null to go ahead. */
async function gate(run: Run, kind: "edit" | "command", summary: string, detail?: string): Promise<string | null> {
  if (run.kind !== "build" || run.id.startsWith("eval:")) return null;
  const [task] = await db.select({ mode: t.tasks.agentMode }).from(t.tasks).where(eq(t.tasks.id, run.taskId));
  if (!needsApproval(asMode(task?.mode), kind)) return null;
  const a = await requestApproval({ taskId: run.taskId, runId: run.id, kind, summary, detail });
  if (!a) return null;
  await step(run, "approval", `Waiting for the team to approve: ${summary}`);
  const cancelled = async () => (await db.select({ s: t.agentRuns.status }).from(t.agentRuns).where(eq(t.agentRuns.id, run.id)))[0]?.s === "cancelled";
  const d = await waitForDecision(a.id, APPROVAL_TIMEOUT_MS, cancelled);
  if (d === "approved") { await step(run, "approval", `Approved: ${summary}`); return null; }
  await step(run, "approval", `${d === "denied" ? "Declined" : "No answer"}: ${summary}`, undefined, false);
  return d === "denied" ? "The team declined this action. Find another way, or explain what you need and why." : "Nobody on the team answered in time, so this did not run. Carry on without it or explain what you need.";
}

export async function runTool(name: string, input: Record<string, unknown>, box: string, run: Run): Promise<{ out: string; err?: boolean }> {
  const s = (k: string) => String(input[k] ?? "");
  const gated = name === "write_file" || name === "edit_file" ? gate(run, "edit", `${name === "write_file" ? "Write" : "Edit"} ${s("path")}`, name === "write_file" ? s("content") : s("new_text"))
    : name === "run" ? gate(run, "command", `Run: ${s("cmd").slice(0, 200)}`, s("cmd")) : null;
  const refusal = gated ? await gated : null;
  if (refusal) return { out: refusal, err: true };
  try {
    switch (name) {
      case "list_files": {
        const r = await sbx.sh(box, `cd -- '${s("path").replace(/'/g, "") || "."}' && (git ls-files -co --exclude-standard 2>/dev/null || find . -type f -not -path '*/node_modules/*') | head -400`, 20_000);
        await step(run, "read", `Listed ${s("path") || "."}`);
        return { out: r.out };
      }
      case "read_file": {
        const out = await sbx.readFile(box, s("path"));
        await step(run, "read", `Read ${s("path")}`);
        return { out: out.length > 60000 ? out.slice(0, 60000) + "\n[truncated]" : out };
      }
      case "search": {
        const pat = s("pattern").replace(/'/g, `'\\''`);
        const r = await sbx.sh(box, `(command -v rg >/dev/null && rg -n --max-count 20 -e '${pat}' ${s("path") || "."} || grep -rnE --exclude-dir=node_modules --exclude-dir=.git '${pat}' ${s("path") || "."}) | head -200`, 30_000);
        await step(run, "read", `Searched for ${s("pattern")}`);
        return { out: r.out || "(no matches)" };
      }
      case "write_file":
        await sbx.writeFile(box, s("path"), s("content"));
        await step(run, "edit", `Wrote ${s("path")}`);
        return { out: "ok" };
      case "edit_file": {
        const cur = await sbx.readFile(box, s("path"));
        const n = cur.split(s("old_text")).length - 1;
        if (n !== 1) return { out: `old_text found ${n} times; must be exactly once`, err: true };
        await sbx.writeFile(box, s("path"), cur.replace(s("old_text"), () => s("new_text")));
        await step(run, "edit", `Edited ${s("path")}`);
        return { out: "ok" };
      }
      case "run": {
        const r = await sbx.sh(box, s("cmd"), 120_000);
        await step(run, "run", `$ ${s("cmd").slice(0, 120)}`, r.out.slice(-6000), r.code === 0);
        // Shell commands edit files too (scaffolders, sed, generators): pick up what changed.
        if (run.kind === "build") {
          const st = await sbx.sh(box, "git status --porcelain --untracked-files=all 2>/dev/null | head -200", 15_000).catch(() => ({ out: "" }));
          for (const l of st.out.split("\n")) { const f = l.slice(3).trim().split(" -> ").pop(); if (f) await noteTouched(run, f); }
        }
        return { out: `exit ${r.code}\n${r.out.slice(-12000)}`, err: r.code !== 0 };
      }
      case "hive_message": {
        if (!run.lane) return { out: "You're not in a Hive.", err: true };
        const to = s("to").trim() || null;
        await postHive(run.taskId, run.lane, s("body"), to);
        await step(run, "note", `Messaged ${to ?? "the Hive"}: ${s("body").slice(0, 120)}`);
        return { out: "sent" };
      }
      case "publish_page": {
        const page = await savePage({ taskId: run.taskId, runId: run.id, title: s("title"), html: s("html") });
        await step(run, "note", `Published a page: ${page.label}`);
        return { out: "published" };
      }
      default:
        return { out: `unknown tool ${name}`, err: true };
    }
  } catch (e) {
    await step(run, "note", `${name} failed`, (e as Error).message, false);
    return { out: (e as Error).message, err: true };
  }
}

/** Pull teammates' messages sent since the run started, so they steer the run live. */
async function steering(run: Run): Promise<string[]> {
  const hive = await hiveInbox(run).catch(() => []);
  return [...hive.map((h) => `(Hive) ${h}`), ...await teamSteering(run)];
}
async function teamSteering(run: Run): Promise<string[]> {
  const rows = await db.select().from(t.messages).where(and(
    eq(t.messages.taskId, run.taskId), eq(t.messages.author, "user"),
    isNull(t.messages.consumedByRun), gt(t.messages.createdAt, run.startedAt!),
  )).orderBy(asc(t.messages.createdAt));
  if (!rows.length) return [];
  for (const r of rows) await db.update(t.messages).set({ consumedByRun: run.id }).where(eq(t.messages.id, r.id));
  const users = await db.select().from(t.users);
  return rows.map((r) => `${users.find((u) => u.id === r.userId)?.name ?? "Teammate"}: ${r.body}`);
}

async function transcript(taskId: string) {
  const rows = await db.select().from(t.messages).where(eq(t.messages.taskId, taskId)).orderBy(asc(t.messages.createdAt));
  const users = await db.select().from(t.users);
  return rows.map((r) => `[${r.author === "user" ? users.find((u) => u.id === r.userId)?.name ?? "user" : r.author}] ${r.body}`).join("\n");
}

async function prepareBox(task: Task, repo: typeof t.repos.$inferSelect | undefined, run?: Run) {
  if (!repo) throw new Error("No repository connected. Add one in Settings → Repositories.");
  const branch = task.branch ?? `plexus/${task.number}-${task.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/-$/, "")}`;
  const token = await repoToken(repo, task.createdBy);
  const box = await sbx.ensureSandbox(task.id, repoCfg(repo), branch, token, task.sandboxId, task.pausedSnapshotId);
  if (task.branch !== branch || task.sandboxId !== box || task.pausedSnapshotId) await setTask(task.id, { branch, sandboxId: box, pausedSnapshotId: null });
  await addExtras(box, task, repo, run);
  const [fresh] = await db.select({ images: t.tasks.images }).from(t.tasks).where(eq(t.tasks.id, task.id));
  const imagesNote = fresh?.images.length
    ? `\n\nThe person attached ${fresh.images.length} image${fresh.images.length === 1 ? "" : "s"} (screenshots or designs): ${fresh.images.map((p) => `.plexus/images/${p.split("/").pop()}`).join(", ")}. Open them before planning or building.`
    : "";
  return { box, branch, imagesNote };
}

async function replyInSlack(task: Task, answer: string, sources: string[]) {
  const [integ] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, task.workspaceId), eq(t.integrations.kind, "slack")));
  const cfg = integ ? decryptJson<{ botToken?: string }>(integ.configEnc, {}) : {};
  if (!cfg.botToken) return;
  const [channel, ts] = task.sourceRef!.split(":");
  const [ws] = await db.select({ slug: t.workspaces.slug }).from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  const text = `${answer.slice(0, 3500)}${sources.length ? `\n\n_Sources: ${sources.slice(0, 5).join(", ")}_` : ""}\n<${process.env.APP_URL ?? ""}/w/${ws.slug}/t/${task.number}|Open in Plexus>`;
  await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST", headers: { authorization: `Bearer ${cfg.botToken}`, "content-type": "application/json" },
    body: JSON.stringify({ channel, thread_ts: ts, text }),
  }).catch(() => {});
}

/** Folder name for a reference repo under .plexus/refs/. */
export const refDir = (r: string) => r.replace(/^(github|gitlab|bitbucket):/, "").replace(/[^\w.-]+/g, "__");

/**
 * Things the agent should see that aren't part of the repo: images attached to the task and read-only
 * reference repos. They live in .plexus/, which git ignores in this checkout, so they never get committed.
 */
async function addExtras(box: string, task: Task, repo: typeof t.repos.$inferSelect, run?: Run) {
  const [fresh] = await db.select({ images: t.tasks.images }).from(t.tasks).where(eq(t.tasks.id, task.id));
  const images = fresh?.images ?? [];
  if (!images.length && !repo.referenceRepos.length) return;
  const added: string[] = [], failed: string[] = [];
  await sbx.sh(box, `mkdir -p .plexus/images .plexus/refs && (grep -qx '.plexus/' .git/info/exclude 2>/dev/null || echo '.plexus/' >> .git/info/exclude)`, 15_000);
  for (const p of images) {
    const name = p.split("/").pop()!;
    const have = await sbx.sh(box, `test -f .plexus/images/${name} && echo __have__`, 10_000);
    if (have.out.includes("__have__")) continue;
    const buf = await readTaskImage(p);
    if (buf) { await sbx.writeFile(box, `.plexus/images/${name}`, buf); added.push(name); }
    else failed.push(`image ${name}`);
  }
  for (const r of repo.referenceRepos) {
    const dir = `.plexus/refs/${refDir(r)}`;
    const have = await sbx.sh(box, `test -d ${dir}/.git && echo __have__`, 10_000);
    if (have.out.includes("__have__")) continue;
    const parsed = parseRepoInput(r);
    if (!parsed) continue;
    const token = await repoToken({ provider: parsed.host, workspaceId: repo.workspaceId }, task.createdBy);
    const url = authUrl(remoteFor({ provider: parsed.host, fullName: parsed.fullName }), token);
    const c = await sbx.sh(box, `git clone -q --depth 1 '${url}' ${dir} 2>&1 && find ${dir} -type f -exec chmod a-w {} + && echo __ok__`, 180_000);
    if (c.out.includes("__ok__")) added.push(r);
    else { failed.push(`reference repo ${r}`); await sbx.sh(box, `rm -rf ${dir}`, 10_000); }
  }
  if (!run) return;
  const imgs = added.filter((a) => !a.includes("/")).length, refs = added.length - imgs;
  const parts = [imgs && `${imgs} image${imgs === 1 ? "" : "s"}`, refs && `${refs} reference repo${refs === 1 ? "" : "s"}`].filter(Boolean);
  if (parts.length) await step(run, "read", `Added ${parts.join(" and ")} next to the code`, added.map((a) => a.includes("/") ? `.plexus/refs/${refDir(a)}` : `.plexus/images/${a}`).join("\n"));
  if (failed.length) await step(run, "read", `Couldn't add ${failed.join(", ")}`, "Check the repo name and that your token can read it.", false);
}

export function repoCfg(repo: typeof t.repos.$inferSelect): sbx.RepoCfg {
  return {
    provider: repo.provider, fullName: repo.fullName, defaultBranch: repo.defaultBranch, image: repo.image, setupScript: repo.setupScript,
    devCommand: repo.devCommand, previewPort: repo.previewPort, previewData: repo.previewData,
    env: decryptJson<Record<string, string>>(repo.envEnc, {}),
    // A base snapshot only counts while it was built with today's setup command.
    snapshotId: repo.snapshotStatus === "ready" && repo.snapshotOf === repo.setupScript ? repo.snapshotId : null,
    services: repo.services, previewPasswordHash: repo.previewPasswordHash, sandboxSize: repo.sandboxSize,
  };
}

/** Frontier model an "Auto" run hands over to if the workspace's own model can't finish. Keyed by run id. */
const fallbacks = new Map<string, string>();

/** The tool-calling loop shared by plan, build and review runs. Falls back to the frontier model for routed runs. */
async function loop(run: Run, task: Task, ctx: Awaited<ReturnType<typeof context>>, box: string, tools: Tool[], firstUser: string) {
  // Planner and builder know what teammates' agents are doing, so parallel work doesn't collide.
  if ((run.kind === "plan" || run.kind === "build") && task.kind === "change") {
    firstUser += await teammatesNote(task, ctx.ws.taskPrefix).catch(() => "");
  }
  try {
    return await loopOnce(run, task, ctx, box, tools, firstUser);
  } catch (e) {
    const fb = fallbacks.get(run.id);
    const msg = (e as Error).message ?? "";
    if (!fb || e instanceof Yield || msg === "cancelled" || msg.startsWith("Spend cap")) throw e;
    fallbacks.delete(run.id);
    await step(run, "note", `Your model couldn't finish, so ${fb.split(":").pop()} is taking over`, msg.slice(0, 2000), false);
    run.model = fb;
    await db.update(t.agentRuns).set({ model: fb }).where(eq(t.agentRuns.id, run.id));
    return loopOnce(run, task, ctx, box, tools, firstUser);
  }
}

/** Keep the conversation so the workspace can fine-tune its own model on it later. Long tool output is trimmed. */
async function saveTrace(run: Run, task: Task, ctx: Awaited<ReturnType<typeof context>>, system: string, messages: Msg[], tools: Tool[]) {
  if (ctx.ws.rules?.keepTraces === false || (splitModel(run.model).provider === "mock" && !process.env.PLEXUS_TRACE_MOCK)) return;
  const trim = messages.map((m) => ({ ...m, content: m.content.map((b) => b.type === "tool_result" && b.content.length > 20000 ? { ...b, content: b.content.slice(0, 20000) + "\n[trimmed]" } : b) }));
  if (JSON.stringify(trim).length > 3_000_000) return;
  await db.insert(t.traces).values({ workspaceId: task.workspaceId, taskId: task.id, runId: run.id, kind: run.kind, model: run.model,
    system, messages: trim, tools, turns: trim.filter((m) => m.role === "assistant").length }).catch(() => {});
}

async function loopOnce(run: Run, task: Task, ctx: Awaited<ReturnType<typeof context>>, box: string, tools: Tool[], firstUser: string) {
  const terminal = new Set(["finish", "submit_plan", "ask_questions", "submit_review", "submit_setup", "submit_verification", "answer", "submit_investigation", "confirm_answer"]);
  if (isCliModel(run.model)) {
    // Claude Code or Codex does the work inside the sandbox; Plexus watches and steers.
    return cliLoop({
      run, task, box, system: systemPrompt(run.kind, ctx), prompt: firstUser,
      tools: tools.filter((x) => terminal.has(x.name) && x.name !== "finish"), write: tools.some((x) => x.name === "write_file"),
      mode: run.kind === "build" ? asMode(task.agentMode) : "full", effort: asEffort(task.effort),
      shell: ctx.ws.rules?.readOnlyShell !== false || !["plan", "review", "ask"].includes(run.kind),
      step: (k, sm, d, ok) => step(run, k, sm, d, ok), steering: () => steering(run), checkCap: () => enforceCap(run, ctx.ws),
    });
  }
  const key = await apiKey(task.workspaceId, run.model);
  const messages: Msg[] = [{ role: "user", content: [{ type: "text", text: firstUser }] }];
  for (let turn = 0; turn < MAX_TURNS[run.kind]; turn++) {
    const [fresh] = await db.select().from(t.agentRuns).where(eq(t.agentRuns.id, run.id));
    if (fresh.status === "cancelled") throw new Error("cancelled");
    await enforceCap(run, ctx.ws);
    const notes = await steering(run);
    if (notes.length && messages.at(-1)?.role === "user") {
      messages.at(-1)!.content.push({ type: "text", text: `Teammates just said:\n${notes.join("\n")}` });
      await step(run, "note", `Picked up ${notes.length} message(s) from the team`);
    }
    const system = systemPrompt(run.kind, ctx);
    const res = await chat({ modelId: run.model, apiKey: key, system, messages, tools, effort: asEffort(task.effort) });
    await db.update(t.agentRuns).set({ inputTokens: sql`${t.agentRuns.inputTokens} + ${res.usage.input}`, outputTokens: sql`${t.agentRuns.outputTokens} + ${res.usage.output}` }).where(eq(t.agentRuns.id, run.id));
    messages.push({ role: "assistant", content: res.content });
    const text = res.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n").trim();
    if (text) await step(run, "think", text.slice(0, 280), text);

    const calls = res.content.filter((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }>[];
    if (!calls.length) {
      messages.push({ role: "user", content: [{ type: "text", text: `Continue. When done, call ${[...terminal].find((n) => tools.some((x) => x.name === n))}.` }] });
      continue;
    }
    const results: Block[] = [];
    for (const c of calls) {
      if (terminal.has(c.name)) {
        await saveTrace(run, task, ctx, system, [...messages.slice(0, -1), { role: "assistant", content: res.content.filter((b) => b.type !== "tool_use" || b.id === c.id) }], tools);
        return { name: c.name, input: c.input };
      }
      // Only tools this run was given may run: Plan mode, for one, gives builders no editing or shell tools.
      const r = tools.some((x) => x.name === c.name) ? await runTool(c.name, c.input, box, run)
        : { out: `The tool ${c.name} isn't available in this run${asMode(task.agentMode) === "plan" ? " (the team set Plan mode: no edits or commands)" : ""}.`, err: true };
      results.push({ type: "tool_result", tool_use_id: c.id, content: r.out || "(empty)", is_error: r.err });
    }
    messages.push({ role: "user", content: results });
  }
  throw new Error(`Stopped after ${MAX_TURNS[run.kind]} turns without finishing`);
}

async function setRepo(id: string, v: Partial<typeof t.repos.$inferSelect>) {
  await db.update(t.repos).set(v).where(eq(t.repos.id, id));
}

export async function execute(run: Run) {
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, run.taskId));
  const ctx = await context(task);
  if (isAuto(run.model)) {
    // "Auto": the workspace's routing picks your own model or the frontier model for this kind of run.
    const r = route(ctx.ws.rules?.routing, run.kind, task.size, ctx.ws.defaultModel);
    if (isAuto(r.model)) throw new Error("Auto routing isn't set up. Choose your model and a frontier model in Settings → Models & keys.");
    await db.update(t.agentRuns).set({ model: r.model, requestedModel: run.model }).where(eq(t.agentRuns.id, run.id));
    run.requestedModel = run.model; run.model = r.model;
    if (r.fallback) fallbacks.set(run.id, r.fallback);
    await step(run, "note", `Auto routing: ${r.side === "own" ? "your model" : "frontier model"} (${r.model.split(":").pop()}) for this ${run.kind}${r.fallback ? ", with the frontier model as backup" : ""}`);
  } else if (run.requestedModel && isAuto(run.requestedModel)) {
    // Resumed after a hand-back: keep the backup the first pass set up.
    const r = route(ctx.ws.rules?.routing, run.kind, task.size, ctx.ws.defaultModel);
    if (r.fallback && run.model !== r.fallback) fallbacks.set(run.id, r.fallback);
  }
  const ask = `TASK: ${task.title}\n\nRequest and discussion so far:\n${await transcript(task.id)}`;

  if (run.kind === "setup") {
    const repo = ctx.repo!;
    await setRepo(repo.id, { setupStatus: "surveying" });
    await setTask(task.id, { status: "in_progress" });
    const { box } = await prepareBox(task, repo, run);
    const out = await loop(run, task, ctx, box, [...READ_TOOLS, RUN_TOOL, SETUP_TOOL],
      `Set up the preview environment for ${repo.fullName.replace(/^local:.*\//, "")}.\nCurrent guesses (replace them): setup="${repo.setupScript}", dev="${repo.devCommand}".`);
    const i = out.input;
    await setRepo(repo.id, {
      setupBrief: String(i.brief_md ?? ""), setupScript: String(i.setup_command || repo.setupScript),
      testCommand: String(i.test_command ?? ""), devCommand: String(i.dev_command || repo.devCommand),
      hasPreview: i.has_preview !== false, setupStatus: "verifying",
    });
    await agentSay(task, "Setup agent finished the survey. Handing over to the verifier to replay it from a clean checkout.");
    await db.insert(t.agentRuns).values({ taskId: task.id, kind: "verify", model: run.requestedModel ?? run.model });
    return;
  }

  if (run.kind === "verify") {
    const repo = ctx.repo!;
    // Fresh sandbox: no state from the setup agent survives. (Not when resuming this same run.)
    if (!run.state) {
      await sbx.destroy(task.sandboxId);
      await setTask(task.id, { sandboxId: null });
    }
    const [cur] = await db.select().from(t.tasks).where(eq(t.tasks.id, task.id));
    const { box } = await prepareBox(cur, repo, run);
    const out = await loop(run, task, ctx, box, [...READ_TOOLS, RUN_TOOL, VERIFY_TOOL],
      `Verify this setup.\nsetup_command: ${repo.setupScript}\ntest_command: ${repo.testCommand || "(none)"}\ndev_command: ${repo.hasPreview ? repo.devCommand : "(no preview)"}\n\nSetup brief:\n${repo.setupBrief ?? ""}`);
    const checks = (out.input.checks as { name: string; ok: boolean; detail?: string }[]) ?? [];
    const passed = out.input.passed === true && checks.every((c) => c.ok);
    let preview = "";
    if (passed && repo.hasPreview) {
      try {
        // startPreview re-runs setup once per sandbox; mark it done since the verifier just ran it.
        await sbx.sh(box, "touch .git/plexus_setup_done", 5_000);
        preview = await sbx.startPreview(box, repoCfg({ ...repo }));
        await setTask(task.id, { previewUrl: preview });
      } catch (e) { checks.push({ name: "Preview starts", ok: false, detail: (e as Error).message }); }
    }
    await setRepo(repo.id, { verification: checks, setupStatus: passed ? "ready" : "failed" });
    // Hosted: build the base snapshot so every task's sandbox starts with setup already done.
    if (passed && sbx.supportsSnapshots()) await db.insert(t.agentRuns).values({ taskId: task.id, kind: "snapshot", model: run.requestedModel ?? run.model });
    await setTask(task.id, { status: passed ? "done" : "in_review" });
    await agentSay(task, passed
      ? `Environment ready. ${checks.length} checks passed.${repo.hasPreview ? " Preview is live." : " No web preview for this repo; tasks will be verified with the test command."}`
      : `Verification found problems: ${checks.filter((c) => !c.ok).map((c) => c.name).join(", ") || String(out.input.summary)}. Tell me what to change and I'll rerun setup.`);
    await audit({ workspaceId: task.workspaceId, actorLabel: "agent", action: passed ? "env.ready" : "env.failed", taskId: task.id });
    return;
  }

  if (run.kind === "snapshot") {
    const repo = ctx.repo;
    if (!repo || !sbx.supportsSnapshots()) return;
    await setRepo(repo.id, { snapshotStatus: "building" });
    await step(run, "run", "Building the base snapshot: fresh clone with setup already run");
    try {
      const token = await repoToken(repo, task.createdBy);
      const snap = await sbx.buildBaseSnapshot(repo.id.slice(0, 8), repoCfg({ ...repo, snapshotId: null }), token);
      if (!snap) return;
      await setRepo(repo.id, { snapshotId: snap.snapshotId, snapshotStatus: "ready", snapshotAt: new Date(), snapshotOf: repo.setupScript });
      await step(run, "run", `Snapshot ready (${Math.round(snap.sizeBytes / 1e6)} MB). New task sandboxes start from it.`);
    } catch (e) {
      await setRepo(repo.id, { snapshotStatus: "failed" });
      throw e;
    }
    return;
  }

  if (run.kind === "ask") {
    const repo = ctx.repo;
    if (!repo) throw new Error("No repository connected. Add one in Settings → Repositories.");
    // One shared read-only sandbox per repo, kept on the default branch and refreshed before each answer.
    const token = await repoToken(repo, task.createdBy);
    const box = await sbx.ensureSandbox(`ask-${repo.id.slice(0, 8)}`, repoCfg(repo), repo.defaultBranch, token, task.sandboxId);
    if (task.sandboxId !== box) await setTask(task.id, { sandboxId: box });
    if (!run.state) await sbx.sh(box, `git fetch -q origin ${repo.defaultBranch} 2>/dev/null && git reset -q --hard FETCH_HEAD 2>/dev/null; true`, 60_000);
    if (task.kind === "support" || task.kind === "memory") {
      const support = task.kind === "support";
      const out = await loop(run, task, ctx, box, [...READ_TOOLS, support ? INVESTIGATE_TOOL : CONFIRM_TOOL], task.description);
      const i = out.input;
      const arr = (v: unknown) => (Array.isArray(v) ? v.map(String).slice(0, 30) : []);
      if (support) {
        const SEV = ["low", "medium", "high", "critical"];
        const ma = i.memory_answer as { question?: string; answer?: string; depends_on?: unknown } | undefined;
        const verdict = (["answered", "bug", "feature", "needs_info"].includes(String(i.verdict)) ? i.verdict : "needs_info") as t.Investigation["verdict"];
        await finishInvestigation(task.id, {
          verdict, customerReply: String(i.customer_reply ?? ""), engineering: String(i.engineering ?? ""),
          steps: arr(i.repro_steps), files: arr(i.files), severity: SEV.includes(String(i.severity)) ? i.severity as t.Severity : undefined,
          answer: ma?.question && ma?.answer ? { question: ma.question, answer: ma.answer, dependsOn: arr(ma.depends_on) } : null,
        });
        await step(run, "note", `Investigation: ${verdict.replace("_", " ")}`);
      } else {
        await finishRecheck(task.id, { stillTrue: i.still_true === true, answer: i.answer ? String(i.answer) : undefined, dependsOn: arr(i.depends_on), note: i.note ? String(i.note) : undefined });
        await step(run, "note", i.still_true === true ? "Answer still true" : "Answer changed");
      }
      await setTask(task.id, { status: "done" });
      return;
    }
    const out = await loop(run, task, ctx, box, [...READ_TOOLS, PAGE_TOOL, ANSWER_TOOL],
      `QUESTION THREAD: ${task.title}\n\nConversation so far (answer the latest question):\n${await transcript(task.id)}`);
    const i = out.input;
    await db.insert(t.messages).values({
      taskId: task.id, author: "agent", body: String(i.answer_md ?? i.plan_md ?? "I couldn't find an answer."),
      meta: { sources: Array.isArray(i.sources) ? (i.sources as { path: string; note?: string }[]).slice(0, 12) : [], followUps: Array.isArray(i.follow_ups) ? (i.follow_ups as string[]).slice(0, 3) : [] },
    });
    await setTask(task.id, {});
    // Asked from Slack: answer in the same thread.
    if (task.source === "slack" && task.sourceRef?.includes(":")) await replyInSlack(task, String(i.answer_md ?? ""), Array.isArray(i.sources) ? (i.sources as { path: string }[]).map((x) => x.path) : []);
    return;
  }

  if (run.kind === "plan") {
    await setTask(task.id, { status: "planning" });
    const { box, imagesNote } = await prepareBox(task, ctx.repo, run);
    const prev = await db.select().from(t.plans).where(eq(t.plans.taskId, task.id)).orderBy(desc(t.plans.version)).limit(1);
    // Questions are asked at most once per task, before the first plan.
    const asked = (await db.select({ meta: t.messages.meta }).from(t.messages).where(eq(t.messages.taskId, task.id))).some((m) => m.meta?.questions);
    const unattended = task.labels.includes("automation");
    const tools = [...READ_TOOLS, ...(asked || prev[0] || unattended ? [] : [ASK_TOOL]), PLAN_TOOL];
    const prompt = prev[0] ? `${ask}\n\nPrevious plan (revise it using the latest discussion):\n${prev[0].bodyMd}`
      : `${ask}${asked ? "\n\nThe team has answered your questions above. Do not ask again; write the plan." : "\n\nIf a product decision is genuinely ambiguous, explore first, then call ask_questions once. Otherwise submit the plan."}`;
    const out = await loop(run, task, ctx, box, tools, prompt + imagesNote);
    if (out.name === "ask_questions") {
      const AREAS = ["product", "design", "engineering"] as const;
      const qs = ((out.input.questions as Omit<t.PlanQuestion, "id">[]) ?? []).slice(0, 6).map((q, i) => ({
        ...q, id: `q${i + 1}`, tag: `Q${i + 1}`, area: AREAS.includes(q.area as t.Area) ? q.area : "product", options: (q.options ?? []).slice(0, 4),
      }));
      await db.insert(t.messages).values({ taskId: task.id, author: "agent", body: "Before I write the plan, a few quick questions.", meta: { questions: qs } });
      await notifyTask(task.id, "message");
      return;
    }
    const variants = (out.input.variants as { title: string; summary: string }[] | undefined) ?? [];
    const brief: t.PlanBrief = {
      title: out.input.title ? String(out.input.title) : undefined,
      context: out.input.context ? String(out.input.context) : undefined,
      motivation: out.input.motivation ? String(out.input.motivation) : undefined,
      grounding: Array.isArray(out.input.grounding) ? (out.input.grounding as { path: string; note: string }[]).slice(0, 20) : [],
      constraints: Array.isArray(out.input.constraints) ? (out.input.constraints as string[]).slice(0, 12) : [],
    };
    await db.insert(t.plans).values({ taskId: task.id, version: (prev[0]?.version ?? 0) + 1, bodyMd: String(out.input.plan_md), variants, brief });
    const size = String(out.input.size ?? "");
    if (["S", "M", "L", "XL"].includes(size)) await setTask(task.id, { size });
    const version = (prev[0]?.version ?? 0) + 1;
    if (task.labels.includes("auto-build")) {
      // Automations ship without a human in the loop: approve the first option and build.
      await db.update(t.plans).set({ approved: true, chosenVariant: variants.length ? 0 : null }).where(and(eq(t.plans.taskId, task.id), eq(t.plans.version, version)));
      await agentSay(task, `Plan v${version} is ready. This automation builds without waiting for approval; merging still needs an approver.`);
      await setTask(task.id, { status: "in_progress" });
      await db.insert(t.agentRuns).values({ taskId: task.id, kind: "build", model: run.requestedModel ?? run.model });
      return;
    }
    await agentSay(task, task.labels.includes("plan")
      ? `Plan v${version} is ready${variants.length ? ` with ${variants.length} options` : ""}. Comment to revise it, or turn it into a task when the team agrees.`
      : `Plan v${version} is ready${variants.length ? ` with ${variants.length} options` : ""}. Comment to revise it, or approve to start building.`);
    return;
  }

  if (run.kind === "build") {
    await setTask(task.id, { status: "in_progress" });
    const { box, imagesNote } = await prepareBox(task, ctx.repo, run);
    const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, task.id)).orderBy(desc(t.plans.version)).limit(1);
    const variant = plan?.chosenVariant != null ? plan.variants[plan.chosenVariant] : null;
    const planOnly = asMode(task.agentMode) === "plan";
    const planText = `Approved plan:\n${plan?.bodyMd ?? "(no plan; infer from the request)"}${variant ? `\n\nChosen option: ${variant.title} — ${variant.summary}` : ""}`;
    const hive = task.hive;

    // Hive lead: split the work between named agents that build side by side, then step back.
    if (hive && hiveOn(hive) && !run.lane && !planOnly) {
      const lead = agentName(task.id, "build");
      const parts = await splitWork({ modelId: run.model, apiKey: await apiKey(task.workspaceId, run.model).catch(() => null), cap: hive.cap,
        request: ask, planMd: `${plan?.bodyMd ?? ""}${variant ? `\nChosen option: ${variant.title}: ${variant.summary}` : ""}`, goal: hive.goal });
      const names = hiveNames(task.id, parts.length);
      await db.delete(t.artifacts).where(and(eq(t.artifacts.taskId, task.id), eq(t.artifacts.kind, "flow")));
      await setTask(task.id, { hive: { ...hive, criteria: hive.criteria.map((c) => ({ text: c.text, met: null })) } });
      await postHive(task.id, lead, `Splitting this into ${parts.length} parts: ${parts.map((p, i) => `${names[i]} takes "${p.title}"`).join("; ")}.${hive.goal ? ` Shared goal: ${hive.goal}` : ""}`);
      await db.insert(t.agentRuns).values(parts.map((p, i) => ({ taskId: task.id, kind: "build" as const, model: run.model, requestedModel: run.requestedModel, lane: names[i], brief: `${p.title}\n${p.brief}` })));
      await step(run, "note", `Started a Hive of ${parts.length} agents: ${names.join(", ")}`);
      return;
    }

    let out: { name: string; input: Record<string, unknown> };
    if (run.lane && hive) {
      const others = (await db.select({ lane: t.agentRuns.lane, brief: t.agentRuns.brief }).from(t.agentRuns)
        .where(and(eq(t.agentRuns.taskId, task.id), isNotNull(t.agentRuns.lane), gt(t.agentRuns.createdAt, new Date(+new Date(run.createdAt) - 5_000)))))
        .filter((x) => x.lane !== run.lane);
      out = await loop(run, task, ctx, box, [...READ_TOOLS, ...WRITE_TOOLS, PAGE_TOOL, HIVE_TOOL],
        `You are ${run.lane}, one agent in a Hive building this task together, side by side in the same working copy.\n\nYour part: ${run.brief ?? "(see plan)"}\n\nThe others:\n${others.map((x) => `- ${x.lane}: ${(x.brief ?? "").split("\n")[0]}`).join("\n") || "- (none)"}\n\n`
        + `${hive.goal ? `Shared goal: ${hive.goal}\n` : ""}${hive.criteria.length ? `Acceptance criteria:\n${hive.criteria.map((c, i) => `${i + 1}. ${c.text}`).join("\n")}\n` : ""}`
        + `\nStay in your part. Before editing a file another agent owns, agree it with them through hive_message. Messages from the Hive and the team reach you between steps.\n\n${ask}\n\n${planText}${imagesNote}`);
      await postHive(task.id, run.lane, `Done: ${String(out.input.summary ?? "my part is finished").slice(0, 600)}`);
      const flows = Array.isArray(out.input.flows) ? (out.input.flows as { title: string; mermaid: string; proof: string }[]).slice(0, 2) : [];
      for (const f of flows) await db.insert(t.artifacts).values({ taskId: task.id, runId: run.id, kind: "flow", label: `${run.lane}: ${String(f.title)}`.slice(0, 120), path: "", body: String(f.mermaid).slice(0, 8000), note: String(f.proof ?? "").slice(0, 2000) });
      if (!(await lastLane(task.id, run.id))) return;
      // The last agent to finish wraps the Hive up: one summary of everyone's work, then the usual checks.
      const done = await db.select().from(t.hiveMessages).where(and(eq(t.hiveMessages.taskId, task.id), gt(t.hiveMessages.createdAt, new Date(+new Date(run.createdAt) - 5_000))));
      const summary = done.filter((m) => m.body.startsWith("Done: ")).map((m) => `**${m.fromName}:** ${m.body.slice(6)}`).join("\n\n");
      out = { name: "finish", input: { summary: `The Hive finished.\n\n${summary}`, flows: [] } };
    } else {
      out = await loop(run, task, ctx, box, planOnly ? [...READ_TOOLS, FINISH_TOOL, PAGE_TOOL] : [...READ_TOOLS, ...WRITE_TOOLS, PAGE_TOOL],
        `${planOnly ? "PLAN MODE: the team has not allowed edits. Do not change any file or run commands. Read the code and describe, file by file, exactly what you would change, then call finish with that as the summary.\n\n" : ""}${ask}\n\n${planText}${imagesNote}`);
    }
    await agentSay(task, String(out.input.summary ?? "Build finished."));
    // What an eval replays: the commit this build started from and the change it made.
    if (ctx.repo) {
      const base = (await sbx.sh(box, `git merge-base HEAD ${ctx.repo.defaultBranch} 2>/dev/null || git rev-parse ${ctx.repo.defaultBranch}`, 15_000)).out.trim().split("\n").pop() ?? "";
      const d = await sbx.diff(box, ctx.repo.defaultBranch);
      await setTask(task.id, { baseSha: /^[0-9a-f]{40}$/.test(base) ? base : task.baseSha, lastDiff: d.slice(0, 200_000) || null });
      // Coding agents (Claude Code, Codex) edit files themselves: the diff is the record of what this task touched.
      await addTouched(task.id, diffFiles(d)).catch(() => {});
    }
    const flows = Array.isArray(out.input.flows) ? (out.input.flows as { title: string; mermaid: string; proof: string }[]).slice(0, 4) : [];
    if (flows.length) {
      await db.delete(t.artifacts).where(and(eq(t.artifacts.taskId, task.id), eq(t.artifacts.kind, "flow")));
      for (const f of flows) {
        await db.insert(t.artifacts).values({ taskId: task.id, runId: run.id, kind: "flow", label: String(f.title).slice(0, 120), path: "", body: String(f.mermaid).slice(0, 8000), note: String(f.proof ?? "").slice(0, 2000) });
      }
      await step(run, "test", `Drew ${flows.length} flow chart${flows.length === 1 ? "" : "s"} of the changed logic`);
    }
    if (ctx.repo && !ctx.repo.hasPreview) {
      // No web UI: prove the change with the repo's own test command instead.
      if (ctx.repo.testCommand) {
        const r = await sbx.sh(box, ctx.repo.testCommand, 300_000);
        await step(run, "test", `$ ${ctx.repo.testCommand.slice(0, 100)} (exit ${r.code})`, r.out.slice(-6000), r.code === 0);
      } else await step(run, "note", "This repo has no web preview and no test command");
    } else {
      try {
        const url = await sbx.startPreview(box, repoCfg(ctx.repo!));
        await setTask(task.id, { previewUrl: url });
        await step(run, "run", `Preview live at ${url}${ctx.repo?.previewPasswordHash ? " (password protected)" : ""}`);
        const [cur] = await db.select().from(t.tasks).where(eq(t.tasks.id, task.id));
        if (cur.prNumber && ctx.repo?.previewLinksOnPr && task.createdBy) {
          const gh = await repoToken(ctx.repo, task.createdBy);
          if (gh) await commentOnChange(ctx.repo, gh, cur.prNumber, `**Preview** for ${ctx.ws.taskPrefix}-${task.number}: ${url}${ctx.repo.previewPasswordHash ? " (password protected)" : ""}`).catch(() => {});
        }
      } catch (e) {
        await step(run, "run", "Preview failed to start", (e as Error).message, false);
      }
    }
    await setTask(task.id, { status: "in_review" });
    await db.insert(t.agentRuns).values([{ taskId: task.id, kind: "review", model: run.requestedModel ?? run.model }, { taskId: task.id, kind: "qa", model: run.requestedModel ?? run.model }]);
    await audit({ workspaceId: task.workspaceId, actorLabel: "agent", action: "task.built", taskId: task.id });
    return;
  }

  if (run.kind === "review") {
    const { box } = await prepareBox(task, ctx.repo, run);
    const d = await sbx.diff(box, ctx.repo!.defaultBranch);
    if (!d.trim()) { await setTask(task.id, { readinessScore: 0, reviewNotes: "No changes found in the sandbox." }); return; }
    const crit = task.hive?.on && task.hive.criteria.length
      ? `\n\nThis task has a shared goal${task.hive.goal ? ` ("${task.hive.goal}")` : ""}. Judge each acceptance criterion against the diff and report it in criteria:\n${task.hive.criteria.map((c, i) => `${i + 1}. ${c.text}`).join("\n")}` : "";
    const out = await loop(run, task, ctx, box, [...READ_TOOLS, PAGE_TOOL, REVIEW_TOOL], `${ask}${crit}\n\nDiff to review:\n\`\`\`diff\n${d.slice(0, 120000)}\n\`\`\``);
    if (crit && Array.isArray(out.input.criteria)) {
      const verdicts = out.input.criteria as { index: number; met: boolean; evidence?: string }[];
      const [cur] = await db.select({ hive: t.tasks.hive }).from(t.tasks).where(eq(t.tasks.id, task.id));
      if (cur?.hive) {
        const criteria = cur.hive.criteria.map((c, i) => { const v = verdicts.find((x) => Number(x.index) === i + 1); return v ? { ...c, met: !!v.met, evidence: v.evidence ? String(v.evidence).slice(0, 400) : undefined } : c; });
        await setTask(task.id, { hive: { ...cur.hive, criteria } });
        const met = criteria.filter((c) => c.met).length;
        await step(run, "test", `Shared goal: ${met} of ${criteria.length} acceptance criteria met`, undefined, met === criteria.length);
      }
    }
    const SEV = ["critical", "high", "medium", "low"];
    const findings = (Array.isArray(out.input.findings) ? out.input.findings as t.Finding[] : [])
      .filter((f) => f && f.title).map((f) => ({ severity: (SEV.includes(f.severity) ? f.severity : "medium") as t.Severity, title: String(f.title).slice(0, 200), detail: f.detail ? String(f.detail).slice(0, 2000) : undefined, file: f.file ? String(f.file) : undefined }))
      .sort((a, b) => SEV.indexOf(a.severity) - SEV.indexOf(b.severity)).slice(0, 30);
    const score = Math.max(0, Math.min(100, Number(out.input.score) || 0));
    const [build] = await db.select({ id: t.agentRuns.id }).from(t.agentRuns)
      .where(and(eq(t.agentRuns.taskId, task.id), eq(t.agentRuns.kind, "build"), eq(t.agentRuns.status, "done"))).orderBy(desc(t.agentRuns.createdAt)).limit(1);
    const [review] = await db.insert(t.reviews).values({ taskId: task.id, runId: run.id, buildRunId: build?.id ?? null, skill: ctx.ws.rules?.reviewGate?.skill ?? null, score, findings }).returning();
    const notes = String(out.input.notes ?? "") || (findings.length ? findings.map((f) => `- **${f.severity}** ${f.title}`).join("\n") : "No findings.");
    await setTask(task.id, { readinessScore: score, reviewNotes: notes });
    await step(run, "test", findings.length ? `Review: ${findings.length} finding${findings.length === 1 ? "" : "s"} (${SEV.map((s) => [s, findings.filter((f) => f.severity === s).length] as const).filter(([, n]) => n).map(([s, n]) => `${n} ${s}`).join(", ")})` : "Review: no findings");
    // The person who started the task can have actionable findings sent straight back to the builder.
    if (task.createdBy && actionable(findings).length) {
      const [owner] = await db.select({ prefs: t.users.prefs }).from(t.users).where(eq(t.users.id, task.createdBy));
      if (owner?.prefs?.autoFollowUps) {
        const sent = await sendFollowUp({ taskId: task.id, reviewId: review.id, userId: task.createdBy, body: followUpText(findings), model: task.model ?? ctx.ws.defaultModel, auto: true });
        await step(run, "note", sent ? "Sent the findings back to the builder (automatic follow-up)" : `Automatic follow-ups stop after ${AUTO_LIMIT} rounds: over to the team`);
      }
    }
    return;
  }

  if (run.kind === "qa") {
    // Re-read: the preview URL was set by the build run.
    const [cur] = await db.select().from(t.tasks).where(eq(t.tasks.id, task.id));
    if (!cur.previewUrl) { await step(run, "test", ctx.repo && !ctx.repo.hasPreview ? "No web preview to capture for this repo" : "No preview to capture", undefined, !ctx.repo || ctx.repo.hasPreview ? false : true); return; }
    // Captures go to Vercel Blob when configured (hosted), otherwise to ARTIFACT_DIR on disk.
    const useBlob = !!process.env.BLOB_READ_WRITE_TOKEN;
    const dir = useBlob ? join(tmpdir(), "plexus-shots", task.id) : `${process.env.ARTIFACT_DIR}/${task.id}`;
    mkdirSync(dir, { recursive: true });
    const save = async (file: string, kind: "screenshot" | "video", label: string) => {
      if (useBlob) {
        // Private store: served only through /api/artifacts after a task access check.
        const contentType = file.endsWith(".webm") ? "video/webm" : file.endsWith(".gif") ? "image/gif" : "image/png";
        await put(`plexus/${task.id}/${file}`, readFileSync(`${dir}/${file}`), { access: "private", contentType, addRandomSuffix: false });
        rmSync(`${dir}/${file}`, { force: true });
      }
      await db.insert(t.artifacts).values({ taskId: task.id, runId: run.id, kind, label, path: `${task.id}/${file}` });
    };
    if (!capture.canCapture()) {
      await step(run, "test", "No browser available here to capture the preview. Set CHROME_PATH on the worker.", undefined, false);
      return;
    }
    await new Promise((r) => setTimeout(r, 8000)); // let the dev server boot
    // Password-protected previews: QA passes the gate with its own header.
    const gate = ctx.repo?.previewPasswordHash ? { "x-plexus-gate": ctx.repo.previewPasswordHash } : undefined;
    for (const [label, w, h] of [["Desktop", 1280, 800], ["Mobile", 390, 844]] as const) {
      const file = `${label.toLowerCase()}-${Date.now()}.png`;
      try {
        await capture.screenshot(cur.previewUrl, `${dir}/${file}`, w, h, gate);
        await save(file, "screenshot", label);
        await step(run, "test", `QA screenshot: ${label}`);
      } catch (e) {
        await step(run, "test", `QA screenshot failed: ${label}`, (e as Error).message, false);
      }
    }
    try {
      const rec = await capture.walkthrough(cur.previewUrl, dir, gate);
      if (rec) {
        const file = `walkthrough-${Date.now()}.${rec.ext}`;
        renameSync(rec.path, `${dir}/${file}`);
        await save(file, "video", "Walkthrough");
        await step(run, "test", "QA recording: walkthrough of the preview");
      }
    } catch (e) {
      await step(run, "test", "QA recording failed", (e as Error).message, false);
    }
  }
}
