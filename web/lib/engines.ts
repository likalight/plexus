/**
 * Coding-agent engines: Claude Code or Codex running inside the task's sandbox.
 *
 * The agent runs in the background in the sandbox and writes its event stream to a log file.
 * The runner reads that log, turns events into steps, and can stop at any time: the run goes
 * back to the queue with its progress saved, and the next runner call picks up where it left off.
 * So a build can take as long as the sandbox allows, not as long as one function call.
 *
 * Teammates' messages steer a live run: the agent is interrupted and resumed with the messages.
 */
import { eventKey } from "@/lib/event";
import { and, eq, sql } from "drizzle-orm";
import { db, t, notifyTask } from "@/db";
import * as sbx from "./sandbox";
import { decrypt, decryptJson, encrypt } from "./crypto";
import { MAX_PAGE_BYTES, PAGE_GUIDE, savePage } from "./pages";
import type { Tool } from "./llm";
import type { CliState } from "@/db/schema";
import { describeToolCall, hookMatcher, hookScript, requestApproval, type Effort, type Mode } from "./approvals";

type Run = typeof t.agentRuns.$inferSelect;
type Task = typeof t.tasks.$inferSelect;
export type Engine = "claude-code" | "codex";

export const isCliModel = (m: string) => m.startsWith("claude-code:") || m.startsWith("codex:");
export const engineOf = (m: string) => (m.startsWith("codex:") ? "codex" : "claude-code") as Engine;
const modelOf = (m: string) => m.slice(m.indexOf(":") + 1);

/** Thrown when a run must hand back to the queue before its time budget runs out. */
export class Yield extends Error { constructor() { super("yield"); } }

const deadlines = new Map<string, number>();
export const setDeadline = (runId: string, at: number) => deadlines.set(runId, at);
export const clearDeadline = (runId: string) => deadlines.delete(runId);
const deadlineOf = (runId: string) => deadlines.get(runId) ?? Infinity;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

const PACKAGES: Record<Engine, { bin: string; pkg: string }> = {
  "claude-code": { bin: "claude", pkg: "@anthropic-ai/claude-code" },
  codex: { bin: "codex", pkg: "@openai/codex" },
};

/** Credentials for the engine: the task owner's own subscription first, then the workspace key. */
async function credentials(task: Task, engine: Engine) {
  const env: Record<string, string> = {};
  const files: { path: string; content: string }[] = [];
  if (process.env.PLEXUS_FAKE_CLI) return { env, files, source: "test" };
  const own = task.createdBy
    ? (await db.select().from(t.userCredentials).where(and(eq(t.userCredentials.userId, task.createdBy), eq(t.userCredentials.provider, engine === "codex" ? "codex" : "claude"))))[0]
    : undefined;
  if (own && engine === "claude-code") { env.CLAUDE_CODE_OAUTH_TOKEN = decrypt(own.secretEnc); return { env, files, source: "your Claude plan" }; }
  if (own && engine === "codex") { files.push({ path: ".codex/auth.json", content: decrypt(own.secretEnc) }); return { env, files, source: "your ChatGPT plan" }; }
  if (engine === "claude-code") {
    // The workspace may route Claude Code through its own gateway or Amazon Bedrock.
    const [ep] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, task.workspaceId), eq(t.modelKeys.provider, "claude-endpoint")));
    if (ep) {
      const c = decryptJson<{ mode: string; baseUrl?: string; authToken?: string; region?: string; awsKeyId?: string; awsSecret?: string; model?: string }>(ep.keyEnc, { mode: "" });
      if (c.model) env.ANTHROPIC_MODEL = c.model;
      if (c.mode === "gateway" && c.baseUrl && c.authToken) {
        env.ANTHROPIC_BASE_URL = c.baseUrl; env.ANTHROPIC_AUTH_TOKEN = c.authToken;
        return { env, files, source: "your workspace's gateway" };
      }
      if (c.mode === "bedrock" && c.region && c.awsKeyId) {
        env.CLAUDE_CODE_USE_BEDROCK = "1"; env.AWS_REGION = c.region;
        if (c.awsSecret) { env.AWS_ACCESS_KEY_ID = c.awsKeyId; env.AWS_SECRET_ACCESS_KEY = c.awsSecret; }
        else env.AWS_BEARER_TOKEN_BEDROCK = c.awsKeyId;
        return { env, files, source: "Amazon Bedrock" };
      }
    }
  }
  const provider = engine === "codex" ? "openai" : "anthropic";
  const [k] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, task.workspaceId), eq(t.modelKeys.provider, provider)));
  if (!k) {
    const ev = await eventKey(task.workspaceId, provider);
    if (ev) { env[engine === "codex" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"] = ev; return { env, files, source: "the event's credits" }; }
    throw new Error(engine === "codex"
      ? "Codex needs a ChatGPT plan (Settings → You) or an OpenAI key (Settings → Models & keys)."
      : "Claude Code needs your Claude plan (Settings → You) or an Anthropic key (Settings → Models & keys).");
  }
  env[engine === "codex" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"] = decrypt(k.keyEnc);
  return { env, files, source: "the workspace key" };
}

/** Install the engine's CLI once per sandbox (sandboxes persist, so this is usually instant). */
async function ensureCli(box: string, engine: Engine) {
  const dir = `${sbx.workDir(box)}/cli`;
  const { bin, pkg } = PACKAGES[engine];
  if (process.env.PLEXUS_FAKE_CLI) {
    await sbx.sh(box, `mkdir -p ${dir}/bin && printf '#!/bin/sh\\nexec node ${q(process.env.PLEXUS_FAKE_CLI)} ${engine} "$@"\\n' > ${dir}/bin/${bin} && chmod +x ${dir}/bin/${bin}`, 10_000);
    return dir;
  }
  const r = await sbx.sh(box, `test -x ${dir}/bin/${bin} && echo __plexus_ok__ || npm install -g --silent --prefix ${dir} ${pkg} 2>&1 | tail -5`, 300_000);
  if (!r.out.includes("__plexus_ok__")) {
    const check = await sbx.sh(box, `test -x ${dir}/bin/${bin} && echo __plexus_ok__`, 10_000);
    if (!check.out.includes("__plexus_ok__")) throw new Error(`Couldn't install ${pkg} in the sandbox:\n${r.out.slice(-800)}`);
  }
  return dir;
}

/**
 * Codex refreshes a ChatGPT login as it runs and writes the new tokens to ~/.codex/auth.json.
 * Copy them back, so the next run (in a fresh sandbox) doesn't start from an expired or rotated login.
 */
async function saveRefreshedCodexLogin(box: string, task: Task) {
  if (!task.createdBy || process.env.PLEXUS_FAKE_CLI) return;
  const [own] = await db.select().from(t.userCredentials).where(and(eq(t.userCredentials.userId, task.createdBy), eq(t.userCredentials.provider, "codex")));
  if (!own) return;
  const now = (await sbx.sh(box, `cat "$HOME/.codex/auth.json" 2>/dev/null`, 10_000)).out.trim();
  try { if (!JSON.parse(now).tokens) return; } catch { return; }
  if (now !== decrypt(own.secretEnc).trim()) await db.update(t.userCredentials).set({ secretEnc: encrypt(now) }).where(and(eq(t.userCredentials.userId, own.userId), eq(t.userCredentials.provider, "codex")));
}

/** Pages the agent wrote to $PLEXUS_PAGES become page artifacts on the task. */
async function collectPages(box: string, dir: string, run: Run, step: (kind: string, summary: string, detail?: string, ok?: boolean) => Promise<void>) {
  const ls = await sbx.sh(box, `ls -1 ${dir}/*.html 2>/dev/null | head -5`, 10_000);
  for (const f of ls.out.split("\n").map((x) => x.trim()).filter((x) => x.endsWith(".html"))) {
    try {
      const html = (await sbx.sh(box, `head -c ${MAX_PAGE_BYTES + 1} ${q(f)}`, 15_000)).out;
      const title = /<title>([^<]{1,120})<\/title>/i.exec(html)?.[1]?.trim() || f.split("/").pop()!.replace(/\.html$/, "");
      const page = await savePage({ taskId: run.taskId, runId: run.id, title, html });
      await sbx.sh(box, `rm -f ${q(f)}`, 10_000);
      await step("note", `Published a page: ${page.label}`);
    } catch (e) { await step("note", `Couldn't publish ${f.split("/").pop()}: ${(e as Error).message}`, undefined, false); }
  }
}

/** The workspace's enabled remote MCP servers, as a Claude Code --mcp-config file. */
async function mcpServersFor(workspaceId: string) {
  const rows = await db.select().from(t.mcpServers).where(and(eq(t.mcpServers.workspaceId, workspaceId), eq(t.mcpServers.enabled, true)));
  const servers: Record<string, unknown> = {};
  for (const r of rows) {
    let headers: Record<string, string> = {};
    if (r.headersEnc) { try { headers = decryptJson<Record<string, string>>(r.headersEnc, {}); } catch { continue; } }
    servers[r.name] = { type: "http", url: r.url, ...(Object.keys(headers).length ? { headers } : {}) };
  }
  const tq = (s: string) => JSON.stringify(s); // a JSON string is a valid TOML basic string
  const toml = Object.entries(servers).map(([name, v]) => {
    const s = v as { url: string; headers?: Record<string, string> };
    const h = s.headers ? `\nhttp_headers = { ${Object.entries(s.headers).map(([k, val]) => `${tq(k)} = ${tq(val)}`).join(", ")} }` : "";
    return `[mcp_servers.${tq(name)}]\nurl = ${tq(s.url)}${h}`;
  }).join("\n\n");
  return { names: Object.keys(servers), json: JSON.stringify({ mcpServers: servers }), toml };
}

/** The command line for one segment of a run. Segment 1 starts fresh; later ones resume with new messages. */
const THINKING: Record<Effort, number> = { low: 0, medium: 8000, high: 32000 };

function command(engine: Engine, model: string, o: { promptFile: string; sysFile: string; write: boolean; shell: boolean; resume: string | null; mcp?: { file: string; names: string[] }; readOnlyTools?: string; settingsFile?: string | null; effort?: Effort; mode?: Mode }) {
  const effort = o.effort ?? "medium";
  if (engine === "claude-code") {
    // A repo can set exactly which tools read-only agents (plan, review, Ask) get; editing tools stay blocked either way.
    const custom = !o.write && o.readOnlyTools?.trim()
      ? o.readOnlyTools.split(/[\s,]+/).filter((x) => /^[A-Za-z][\w:()*.-]*$/.test(x) && !/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(x)).join(",")
      : "";
    const base = custom || (o.write ? "Read,Edit,MultiEdit,Write,Bash,Glob,Grep,TodoWrite" : o.shell ? "Read,Bash,Glob,Grep,TodoWrite" : "Read,Glob,Grep,TodoWrite");
    const tools = [base, ...(o.mcp?.names ?? []).map((n) => `mcp__${n}`)].join(",");
    return [
      `MAX_THINKING_TOKENS=${THINKING[effort]}`,
      "claude", "-p", `"$(cat ${o.promptFile})"`, "--output-format", "stream-json", "--verbose",
      ...(o.settingsFile ? ["--settings", q(o.settingsFile)] : []),
      ...(model && model !== "default" ? ["--model", q(model)] : []),
      "--max-turns", "120", "--append-system-prompt", `"$(cat ${o.sysFile})"`,
      "--allowedTools", q(tools), ...(o.write ? [] : ["--disallowedTools", q(`Edit,MultiEdit,Write,NotebookEdit${o.shell ? "" : ",Bash"}`)]),
      ...(o.mcp?.names.length ? ["--mcp-config", q(o.mcp.file)] : []),
      "--permission-mode", "acceptEdits", ...(o.resume ? ["--resume", q(o.resume)] : []),
    ].join(" ");
  }
  // Codex: the sandbox already isolates the run, so Codex's own sandbox is turned off.
  // Codex runs headless, so it can't stop to ask: Plan mode makes it read-only; other modes run as Full (the task sandbox still isolates it).
  const base = ["codex", "exec", ...(o.resume ? ["resume", q(o.resume)] : []), "--json", "--skip-git-repo-check",
    ...(o.mode === "plan" || !o.write ? ["--sandbox", "read-only"] : ["--dangerously-bypass-approvals-and-sandbox"]),
    "-c", q(`model_reasoning_effort="${effort}"`), ...(model && model !== "default" ? ["--model", q(model)] : [])];
  return [...base, `"$(cat ${o.sysFile}; echo; cat ${o.promptFile})"`].join(" ");
}

type Parsed = { steps: { kind: string; summary: string; detail?: string; ok?: boolean }[]; sessionId?: string; result?: string; tokensIn: number; tokensOut: number };

/** Turn engine events (one JSON object per line) into run steps. */
function parse(engine: Engine, lines: string[]): Parsed {
  const out: Parsed = { steps: [], tokensIn: 0, tokensOut: 0 };
  for (const line of lines) {
    let e: Record<string, unknown>;
    try { e = JSON.parse(line); } catch { continue; }
    if (engine === "claude-code") {
      if (e.type === "system" && e.session_id) out.sessionId = String(e.session_id);
      if (e.type === "assistant") {
        const content = ((e.message as { content?: unknown[] })?.content ?? []) as Record<string, unknown>[];
        for (const c of content) {
          if (c.type === "text" && String(c.text).trim()) out.steps.push({ kind: "think", summary: String(c.text).slice(0, 280), detail: String(c.text) });
          if (c.type === "tool_use") out.steps.push(toolStep(String(c.name), (c.input ?? {}) as Record<string, unknown>));
        }
      }
      if (e.type === "result") {
        out.result = String(e.result ?? "");
        if (e.session_id) out.sessionId = String(e.session_id);
        const u = (e.usage ?? {}) as Record<string, number>;
        out.tokensIn += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0); out.tokensOut += u.output_tokens ?? 0;
        if (e.is_error || e.subtype !== "success") out.steps.push({ kind: "note", summary: `Agent stopped: ${String(e.subtype ?? "error")}`, detail: String(e.result ?? ""), ok: false });
      }
    } else {
      if (e.type === "thread.started" && e.thread_id) out.sessionId = String(e.thread_id);
      const item = (e.item ?? {}) as Record<string, unknown>;
      if (e.type === "item.completed") {
        if (item.type === "agent_message") { out.result = String(item.text ?? ""); out.steps.push({ kind: "think", summary: String(item.text ?? "").slice(0, 280), detail: String(item.text ?? "") }); }
        if (item.type === "command_execution") out.steps.push({ kind: "run", summary: `$ ${String(item.command ?? "").slice(0, 120)}`, detail: String(item.aggregated_output ?? "").slice(-6000), ok: (item.exit_code ?? 0) === 0 });
        if (item.type === "file_change") for (const ch of (item.changes ?? []) as { path?: string }[]) out.steps.push({ kind: "edit", summary: `Edited ${ch.path ?? "a file"}` });
      }
      if (e.type === "turn.completed") { const u = (e.usage ?? {}) as Record<string, number>; out.tokensIn += u.input_tokens ?? 0; out.tokensOut += u.output_tokens ?? 0; }
      if (e.type === "error" || e.type === "turn.failed") out.steps.push({ kind: "note", summary: "Agent error", detail: JSON.stringify(e).slice(0, 2000), ok: false });
    }
  }
  return out;
}

function toolStep(name: string, input: Record<string, unknown>) {
  const s = (k: string) => String(input[k] ?? "");
  switch (name) {
    case "Read": return { kind: "read", summary: `Read ${s("file_path").replace(/^.*\/sandbox\//, "")}` };
    case "Glob": return { kind: "read", summary: `Listed ${s("pattern")}` };
    case "Grep": return { kind: "read", summary: `Searched for ${s("pattern")}` };
    case "Edit": case "MultiEdit": return { kind: "edit", summary: `Edited ${s("file_path").replace(/^.*\/sandbox\//, "")}` };
    case "Write": return { kind: "edit", summary: `Wrote ${s("file_path").replace(/^.*\/sandbox\//, "")}` };
    case "Bash": return { kind: "run", summary: `$ ${s("command").slice(0, 120)}` };
    case "TodoWrite": return { kind: "note", summary: "Updated its to-do list" };
    default: return { kind: "note", summary: `Used ${name}` };
  }
}

/** How the agent hands back a structured answer: a JSON block at the end of its final message. */
function answerFormat(tools: Tool[]) {
  return `\n\nWhen you are finished, end your final message with exactly one fenced \`\`\`json block containing {"tool": "<name>", "input": {...}} for ONE of these, with input matching its schema:\n${tools.map((x) => `- ${x.name}: ${x.description}\n  schema: ${JSON.stringify(x.input_schema)}`).join("\n")}`;
}

function extractAnswer(text: string, tools: Tool[]): { name: string; input: Record<string, unknown> } | null {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const brace = text.lastIndexOf("{\"tool\"");
  if (brace >= 0) blocks.push(text.slice(brace));
  for (const b of blocks.reverse()) {
    try {
      const j = JSON.parse(b.trim());
      if (j && typeof j.tool === "string" && tools.some((x) => x.name === j.tool)) return { name: j.tool, input: j.input ?? {} };
    } catch { /* try the next block */ }
  }
  return null;
}

async function setState(runId: string, state: CliState) {
  await db.update(t.agentRuns).set({ state }).where(eq(t.agentRuns.id, runId));
}

/**
 * Run (or keep running) the coding agent for this run. Returns the terminal answer, like the
 * built-in loop. `tools` are the answers the run may end with; `write` lets the agent edit files.
 */
export async function cliLoop(o: {
  run: Run; task: Task; box: string; system: string; prompt: string; tools: Tool[]; write: boolean; shell?: boolean;
  step: (kind: string, summary: string, detail?: string, ok?: boolean) => Promise<void>;
  steering: () => Promise<string[]>; checkCap?: () => Promise<void>;
  mode?: Mode; effort?: Effort;
}): Promise<{ name: string; input: Record<string, unknown> }> {
  const { run, task, box } = o;
  const engine = engineOf(run.model);
  const model = modelOf(run.model);
  const D = sbx.workDir(box);
  const id = run.id.slice(0, 8);
  const [fresh] = await db.select().from(t.agentRuns).where(eq(t.agentRuns.id, run.id));
  let state: CliState = fresh.state ?? { seg: 0, offset: 0 };
  const proofFile = `${D}/${id}-proof.json`;

  const [repoRow] = task.repoId ? await db.select({ readOnlyTools: t.repos.readOnlyTools }).from(t.repos).where(eq(t.repos.id, task.repoId)) : [];
  // Request and Allow modes: Claude Code asks the team through a hook before gated tools run.
  const gateTools = engine === "claude-code" && o.write && o.mode ? hookMatcher(o.mode) : null;
  const approvalDir = `${D}/${id}-approvals`;
  const syncApprovals = async () => {
    if (!gateTools) return;
    const ls = await sbx.sh(box, `cd ${approvalDir} 2>/dev/null && for f in *.req; do [ -f "$f" ] || continue; echo "@@${"$"}{f%.req}"; head -c 20000 "$f"; echo; done`, 15_000);
    for (const block of ls.out.split("@@").slice(1)) {
      const nl = block.indexOf("\n"); const key = block.slice(0, nl).trim(); const raw = block.slice(nl + 1).trim();
      if (!key) continue;
      const d = describeToolCall(raw);
      const made = await requestApproval({ taskId: run.taskId, runId: run.id, kind: d.kind, summary: d.summary, detail: d.detail, externalKey: key });
      if (made) await o.step("approval", `Waiting for the team to approve: ${d.summary}`);
    }
    const decided = (await db.select().from(t.approvals).where(eq(t.approvals.runId, run.id)))
      .filter((a) => a.externalKey && a.status !== "pending" && !(state.answered ?? []).includes(a.externalKey));
    for (const a of decided) {
      const ok = a.status === "approved";
      await sbx.sh(box, `cd ${approvalDir} && ${ok ? `touch ${a.externalKey}.ok` : `printf %s ${q(a.status === "expired" ? "Nobody answered in time." : "")} > ${a.externalKey}.no`}`, 10_000);
      await o.step("approval", `${ok ? "Approved" : a.status === "denied" ? "Declined" : "No answer"}: ${a.summary}`, undefined, ok);
      state = { ...state, answered: [...(state.answered ?? []), a.externalKey!] };
      await setState(run.id, state);
    }
  };
  const launch = async (prompt: string, resume: string | null) => {
    const cli = await ensureCli(box, engine);
    const creds = await credentials(task, engine);
    const seg = state.seg + 1;
    const mcp = await mcpServersFor(task.workspaceId);
    // Codex reads MCP servers from its config file; Claude Code takes --mcp-config.
    if (engine === "codex" && mcp.names.length) creds.files.push({ path: ".codex/config.toml", content: mcp.toml });
    const files = [
      `mkdir -p ${D} && umask 077`,
      `cat > ${D}/${id}-prompt.txt <<'PLEXUS_EOF'\n${prompt}\nPLEXUS_EOF`,
      `cat > ${D}/${id}-sys.txt <<'PLEXUS_EOF'\n${o.system}\nPLEXUS_EOF`,
      `cat > ${D}/${id}-env <<'PLEXUS_EOF'\n${Object.entries(creds.env).map(([k, v]) => `export ${k}=${q(v)}`).join("\n")}\nPLEXUS_EOF`,
      ...(engine === "claude-code" && mcp.names.length ? [`cat > ${D}/${id}-mcp.json <<'PLEXUS_EOF'\n${mcp.json}\nPLEXUS_EOF`] : []),
      ...(gateTools ? [
        `mkdir -p ${approvalDir}`,
        `cat > ${D}/${id}-hook.sh <<'PLEXUS_EOF'\n${hookScript(approvalDir)}\nPLEXUS_EOF`, `chmod +x ${D}/${id}-hook.sh`,
        `cat > ${D}/${id}-settings.json <<'PLEXUS_EOF'\n${JSON.stringify({ hooks: { PreToolUse: [{ matcher: gateTools, hooks: [{ type: "command", command: `${D}/${id}-hook.sh`, timeout: 900 }] }] } })}\nPLEXUS_EOF`,
      ] : []),
      ...creds.files.map((f) => `mkdir -p "$HOME/${f.path.split("/").slice(0, -1).join("/")}" && cat > "$HOME/${f.path}" <<'PLEXUS_EOF'\n${f.content}\nPLEXUS_EOF`),
    ];
    const w = await sbx.sh(box, files.join("\n"), 20_000);
    if (w.code !== 0) throw new Error(`Couldn't prepare the agent: ${w.out.slice(-400)}`);
    // A workspace endpoint that names its own model (e.g. a Bedrock inference profile) wins over the picker.
    const cmd = command(engine, creds.env.ANTHROPIC_MODEL ? "default" : model, { promptFile: `${D}/${id}-prompt.txt`, sysFile: `${D}/${id}-sys.txt`, write: o.write, shell: o.shell !== false, resume, mcp: { file: `${D}/${id}-mcp.json`, names: mcp.names }, readOnlyTools: repoRow?.readOnlyTools, settingsFile: gateTools ? `${D}/${id}-settings.json` : null, effort: o.effort, mode: o.mode });
    // Secrets are read from a private file that deletes itself as the agent starts.
    const script = `. ${D}/${id}-env; rm -f ${D}/${id}-env; export PATH=${cli}/bin:$PATH; export PLEXUS_PROOF=${proofFile}; mkdir -p ${D}/${id}-pages; export PLEXUS_PAGES=${D}/${id}-pages; `
      + `setsid bash -c ${q(`${cmd} > ${D}/${id}-${seg}.jsonl 2> ${D}/${id}-${seg}.err < /dev/null; echo $? > ${D}/${id}-${seg}.exit`)} & echo $! > ${D}/${id}.pid`;
    await sbx.spawnBackground(box, script);
    state = { ...state, seg, offset: 0, pid: true };
    await setState(run.id, state);
    await o.step("run", `${engine === "codex" ? "Codex" : "Claude Code"} started${seg > 1 ? " again with the team's messages" : ""} (${creds.source})`);
  };
  const stop = () => sbx.sh(box, `kill -TERM -- -$(cat ${D}/${id}.pid 2>/dev/null) 2>/dev/null; pkill -f ${id}-${state.seg}.jsonl 2>/dev/null; true`, 10_000);

  if (state.seg === 0) {
    const proofAsk = o.write
      ? `\n\nWhen the change is done and verified, write a JSON file to the path in $PLEXUS_PROOF (use bash: cat > "$PLEXUS_PROOF") with {"summary": "what changed, for the team", "flows": [{"title": "...", "mermaid": "flowchart TD ...", "proof": "the test or evidence that exercises this path"}]} — one Mermaid flowchart per code path you changed (max 4; mark new nodes :::added, changed :::changed). Do not commit, push or touch git remotes.`
      : "";
    const pageAsk = `\n\n${PAGE_GUIDE} To publish one, write it as an .html file in the folder in $PLEXUS_PAGES; its <title> becomes the page title.`;
    await launch(o.prompt + proofAsk + pageAsk + (o.tools.length && !o.write ? answerFormat(o.tools) : ""), null);
  }

  for (;;) {
    const [cur] = await db.select({ status: t.agentRuns.status }).from(t.agentRuns).where(eq(t.agentRuns.id, run.id));
    if (cur.status === "cancelled") { await stop(); throw new Error("cancelled"); }
    if (o.checkCap) { try { await o.checkCap(); } catch (e) { await stop(); throw e; } }
    await syncApprovals().catch((e) => console.error("approvals", e));

    const log = `${D}/${id}-${state.seg}`;
    const r = await sbx.sh(box, `tail -c +${state.offset + 1} ${log}.jsonl 2>/dev/null | head -c 400000; printf '\\n__PLEXUS__'; cat ${log}.exit 2>/dev/null`, 30_000);
    const [chunk, exitPart = ""] = r.out.split("\n__PLEXUS__");
    const cut = chunk.lastIndexOf("\n");
    const complete = cut >= 0 ? chunk.slice(0, cut) : "";
    const exited = exitPart.trim() !== "";
    if (complete) {
      const p = parse(engine, complete.split("\n").filter(Boolean));
      for (const s of p.steps) await o.step(s.kind, s.summary, s.detail, s.ok ?? true);
      if (p.tokensIn || p.tokensOut) {
        await db.update(t.agentRuns).set({ inputTokens: sql`${t.agentRuns.inputTokens} + ${p.tokensIn}`, outputTokens: sql`${t.agentRuns.outputTokens} + ${p.tokensOut}` }).where(eq(t.agentRuns.id, run.id));
      }
      state = { ...state, offset: state.offset + Buffer.byteLength(complete) + 1, sessionId: p.sessionId ?? state.sessionId, result: p.result ?? state.result };
      await setState(run.id, state);
      await notifyTask(run.taskId, "step");
    }

    // Steering: interrupt and resume with what teammates just said.
    const notes = await o.steering();
    if (notes.length) {
      await o.step("note", `Picked up ${notes.length} message(s) from the team`);
      if (!exited) await stop();
      await launch(`Teammates just said:\n${notes.join("\n")}\n\nAdapt your work to this and carry on.${!o.write && o.tools.length ? answerFormat(o.tools) : ""}`, state.sessionId ?? null);
      continue;
    }

    if (exited && (cut < 0 || chunk.slice(cut + 1).trim() === "")) {
      const code = Number(exitPart.trim());
      const err = (await sbx.sh(box, `tail -c 1500 ${log}.err 2>/dev/null`, 10_000)).out.trim();
      if (engine === "codex") await saveRefreshedCodexLogin(box, task);
      await collectPages(box, `${D}/${id}-pages`, run, o.step);
      if (!o.write && run.kind === "build") return { name: "finish", input: { summary: state.result ?? "Planned the change without editing (Plan mode).", flows: [] } };
      if (o.write) {
        const proof = (await sbx.sh(box, `cat ${proofFile} 2>/dev/null`, 10_000)).out.trim();
        let parsed: Record<string, unknown> = {};
        try { parsed = proof ? JSON.parse(proof) : {}; } catch { /* fall back to the final message */ }
        if (code !== 0 && !proof && !state.result) throw new Error(`The coding agent exited with code ${code}.${err ? `\n${err}` : ""}`);
        return { name: "finish", input: { summary: parsed.summary ?? state.result ?? "Build finished.", flows: parsed.flows ?? [] } };
      }
      const answer = extractAnswer(state.result ?? "", o.tools);
      if (answer) return answer;
      if (code !== 0) throw new Error(`The coding agent exited with code ${code}.${err ? `\n${err}` : ""}`);
      // Last resort: treat the final message as the answer for runs with one natural shape.
      const only = o.tools.find((x) => x.name === "submit_plan") ? "submit_plan" : o.tools.find((x) => x.name === "submit_review") ? "submit_review" : null;
      if (only === "submit_plan") return { name: only, input: { plan_md: state.result ?? "" } };
      if (only === "submit_review") return { name: only, input: { score: 50, findings: [], notes: state.result ?? "" } };
      throw new Error("The coding agent finished without the structured answer this step needs.");
    }

    if (Date.now() > deadlineOf(run.id)) throw new Yield();
    await sleep(3000);
  }
}
