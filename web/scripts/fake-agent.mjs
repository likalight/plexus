#!/usr/bin/env node
// Test double for Claude Code / Codex: emits the same event stream shapes with delays,
// edits README.md when allowed, writes the proof file, and ends with a structured answer.
import { appendFileSync, writeFileSync, existsSync } from "node:fs";
const [engine, ...args] = process.argv.slice(2);
const arg = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : undefined; };
const prompt = engine === "codex" ? args.at(-1) ?? "" : arg("-p") ?? "";
const write = engine === "codex" ? !/Do not modify/.test(prompt) && /PLEXUS_PROOF/.test(prompt) : (arg("--allowedTools") ?? "").includes("Edit");
const delay = Number(process.env.FAKE_DELAY_MS ?? 700);
const session = arg("--resume") ?? (engine === "codex" && args[1] === "resume" ? args[2] : `fake-${Date.now().toString(36)}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const emit = async (o) => { process.stdout.write(JSON.stringify(o) + "\n"); await sleep(delay); };
const claudeTool = (name, input) => emit({ type: "assistant", message: { content: [{ type: "tool_use", id: "t" + Math.random(), name, input }] } });
const say = (text) => engine === "codex" ? emit({ type: "item.completed", item: { type: "agent_message", text } }) : emit({ type: "assistant", message: { content: [{ type: "text", text }] } });
const cmd = (command) => engine === "codex" ? emit({ type: "item.completed", item: { type: "command_execution", command, exit_code: 0, aggregated_output: "ok" } }) : claudeTool("Bash", { command });

const answers = {
  submit_plan: { title: "Fake plan", context: "Test double.", plan_md: "## Steps\n1. Change README.\n2. Verify.", variants: [{ title: "Minimal", summary: "Smallest change." }, { title: "Polished", summary: "Plus tidy-ups." }], grounding: [{ path: "README.md", note: "Docs" }], constraints: ["No new dependencies"] },
  submit_setup: { brief_md: "## What the app is\nTest double survey.", setup_command: "true", test_command: "test -f README.md", dev_command: existsSync("index.html") ? "python3 -m http.server $PORT --bind 0.0.0.0" : "", has_preview: existsSync("index.html") },
  submit_verification: { passed: true, summary: "Replayed.", checks: [{ name: "Fresh checkout is clean", ok: true }, { name: "Setup command exits 0", ok: true }] },
  answer: { answer_md: "Fake answer: the app lives in index.html.", sources: [{ path: "index.html", note: "Entry page" }], follow_ups: ["Add a footer"] },
  submit_review: { score: 82, notes: "Fake review.", findings: [{ severity: "low", title: "Fake nit", file: "README.md" }] },
};

if (engine === "codex") await emit({ type: "thread.started", thread_id: session });
else await emit({ type: "system", subtype: "init", session_id: session });
if (/Teammates just said/.test(prompt)) await say("Got it, adjusting to the team's message.");
if (engine === "codex") await cmd("cat README.md"); else await claudeTool("Read", { file_path: "/vercel/sandbox/README.md" });
for (let i = 0; i < Number(process.env.FAKE_STEPS ?? 3); i++) await cmd(`echo working ${i + 1}`);
let final = "Done.";
if (write) {
  appendFileSync("README.md", `\n<!-- fake ${engine} change -->\n`);
  if (engine === "codex") await emit({ type: "item.completed", item: { type: "file_change", changes: [{ path: "README.md" }] } });
  else await claudeTool("Edit", { file_path: "/vercel/sandbox/README.md" });
  if (process.env.PLEXUS_PROOF) writeFileSync(process.env.PLEXUS_PROOF, JSON.stringify({ summary: `Fake ${engine} build: appended a marker to README.md.`, flows: [{ title: "README change", mermaid: "flowchart TD\n  A[Request] --> B[Edit README]:::added", proof: "git diff shows README.md changed" }] }));
  final = "Change made and verified.";
} else {
  const tool = ["submit_plan", "submit_setup", "submit_verification", "submit_review", "answer"].find((n) => prompt.includes(`- ${n}:`));
  if (tool) final = `All done.\n\n\`\`\`json\n${JSON.stringify({ tool, input: answers[tool] })}\n\`\`\``;
}
if (engine === "codex") { await say(final); await emit({ type: "turn.completed", usage: { input_tokens: 1200, output_tokens: 300 } }); }
else await emit({ type: "result", subtype: "success", is_error: false, result: final, session_id: session, usage: { input_tokens: 1200, output_tokens: 300 } });
