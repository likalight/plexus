/**
 * Provider-agnostic tool-calling chat. Internal format follows Anthropic's
 * content blocks; OpenAI-compatible providers (OpenAI, OpenRouter) are translated.
 * Model ids are "provider:model", e.g. "anthropic:claude-sonnet-5-5",
 * "openrouter:moonshotai/kimi-k2", "openai:gpt-5", or "mock:demo" (offline).
 */

export type Block =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export type Msg = { role: "user" | "assistant"; content: Block[] };
export type Tool = { name: string; description: string; input_schema: Record<string, unknown> };
export type ChatResult = { content: Block[]; stop: "tool_use" | "end"; usage: { input: number; output: number } };

export const PROVIDERS = ["anthropic", "openai", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number] | "mock" | "custom";
/** A workspace's own OpenAI-compatible endpoint (vLLM, Ollama, Together, Fireworks, a company gateway…). */
export type CustomEndpoint = { baseUrl: string; key?: string; models: string[] };

export { MODEL_CHOICES } from "./models";

export function splitModel(id: string): { provider: Provider; model: string } {
  const i = id.indexOf(":");
  if (i < 0) return { provider: "anthropic", model: id };
  return { provider: id.slice(0, i) as Provider, model: id.slice(i + 1) };
}

export async function chat(opts: {
  modelId: string; apiKey: string | null; system: string; messages: Msg[]; tools: Tool[]; maxTokens?: number;
  /** low | medium | high: reasoning effort for models that take it (OpenAI reasoning models). */
  effort?: "low" | "medium" | "high";
}): Promise<ChatResult> {
  const { provider, model } = splitModel(opts.modelId);
  if (provider === "mock") return mockChat(opts.messages, opts.tools);
  if (!opts.apiKey) throw new Error(provider === "custom" ? "No model endpoint saved. Add one in Settings → Models & keys." : `No API key saved for ${provider}. Add one in Settings → Models.`);
  return provider === "anthropic"
    ? anthropicChat(model, opts.apiKey, opts)
    : openaiChat(provider, model, opts.apiKey, opts);
}

async function anthropicChat(model: string, key: string, o: { system: string; messages: Msg[]; tools: Tool[]; maxTokens?: number }): Promise<ChatResult> {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: o.maxTokens ?? 8000, system: o.system, messages: o.messages, tools: o.tools }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`Anthropic ${r.status}: ${j?.error?.message ?? JSON.stringify(j)}`);
  const content = (j.content as Block[]).filter((b) => b.type === "text" || b.type === "tool_use");
  return {
    content,
    stop: j.stop_reason === "tool_use" ? "tool_use" : "end",
    usage: { input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0 },
  };
}

async function openaiChat(provider: Provider, model: string, key: string, o: { system: string; messages: Msg[]; tools: Tool[]; maxTokens?: number; effort?: "low" | "medium" | "high" }): Promise<ChatResult> {
  const reasoning = provider === "openai" && /^(gpt-5|o\d)/.test(model) && o.effort ? { reasoning_effort: o.effort } : {};
  let url = provider === "openrouter" ? "https://openrouter.ai/api/v1/chat/completions" : "https://api.openai.com/v1/chat/completions";
  if (provider === "custom") {
    // The saved "key" for a custom endpoint is JSON: where to send requests, and the optional key.
    const ep = JSON.parse(key) as CustomEndpoint;
    url = `${ep.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    key = ep.key ?? "";
  }
  const msgs = toOpenAIMessages(o.system, o.messages);
  const r = await fetch(url, {
    method: "POST",
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json" },
    body: JSON.stringify({
      model, messages: msgs, max_completion_tokens: o.maxTokens ?? 8000, ...reasoning,
      tools: toOpenAITools(o.tools),
    }),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(`${provider} ${r.status}: ${j?.error?.message ?? JSON.stringify(j)}`);
  const msg = j.choices?.[0]?.message ?? {};
  const content: Block[] = [];
  if (msg.content) content.push({ type: "text", text: msg.content });
  for (const c of msg.tool_calls ?? []) {
    let input: Record<string, unknown> = {};
    try { input = JSON.parse(c.function.arguments || "{}"); } catch { input = { _raw: c.function.arguments }; }
    content.push({ type: "tool_use", id: c.id, name: c.function.name, input });
  }
  return {
    content,
    stop: content.some((b) => b.type === "tool_use") ? "tool_use" : "end",
    usage: { input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0 },
  };
}


/** Anthropic-style blocks → OpenAI chat messages (also the shape most fine-tuning tools take). */
export function toOpenAIMessages(system: string, messages: Msg[]) {
  const msgs: Record<string, unknown>[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "assistant") {
      const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
      const calls = m.content.filter((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }>[];
      msgs.push({
        role: "assistant", content: text || null,
        ...(calls.length ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function", function: { name: c.name, arguments: JSON.stringify(c.input) } })) } : {}),
      });
    } else {
      for (const b of m.content) {
        if (b.type === "tool_result") msgs.push({ role: "tool", tool_call_id: b.tool_use_id, content: b.content });
      }
      const text = m.content.filter((b) => b.type === "text").map((b) => (b as { text: string }).text).join("\n");
      if (text) msgs.push({ role: "user", content: text });
    }
  }
  return msgs;
}

export const toOpenAITools = (tools: Tool[]) => tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));

/**
 * Offline model for demos and tests: deterministic, follows the same tool protocol.
 * Plan runs submit a plan; build runs append a note to the README; review runs score.
 */
function mockChat(messages: Msg[], tools: Tool[]): ChatResult {
  const names = tools.map((t) => t.name);
  const turns = messages.filter((m) => m.role === "assistant").length;
  const first = messages[0]?.content.find((b) => b.type === "text") as { text: string } | undefined;
  const ask = (first?.text ?? "").split("\n").find((l) => l.startsWith("TASK:"))?.slice(5).trim() ?? "the change";
  const id = `mock_${turns}`;
  // What the mock "saw": the text of every tool result so far.
  const listing = messages.flatMap((m) => m.content).filter((b) => b.type === "tool_result").map((b) => (b as { content: string }).content).join("\n");
  const call = (name: string, input: Record<string, unknown>): ChatResult =>
    ({ content: [{ type: "tool_use", id, name, input }], stop: "tool_use", usage: { input: 0, output: 0 } });

  if (names.includes("submit_plan")) {
    if (turns === 0) return call("list_files", { path: "." });
    if (names.includes("ask_questions")) {
      return call("ask_questions", { questions: [
        { area: "product", title: "Who is this mainly for", prompt: "This decides how much explanation the change needs.", options: [
          { label: "Day-to-day users", detail: "Keep it fast and familiar.", recommended: true },
          { label: "New users", detail: "Add hints and a clear first step." } ] },
        { area: "design", title: "Where should it sit", prompt: "Placement changes how discoverable it is.", options: [
          { label: "Next to the existing actions", recommended: true }, { label: "In its own section" } ] },
        { area: "engineering", title: "How big should it be", prompt: "A small change ships today; a larger one touches more files.", options: [
          { label: "Smallest useful change", recommended: true }, { label: "Do it properly, even if bigger" } ] },
      ] });
    }
    const files = listing.split("\n").map((l) => l.trim()).filter((l) => /^[\w./-]+\.[a-z]+$/i.test(l)).slice(0, 3);
    return call("submit_plan", { size: "S",
      title: ask.slice(0, 80), context: "A small web app (offline demo survey of the repository).",
      motivation: "Requested by the team; the answers above set the scope.",
      grounding: files.map((f) => ({ path: f, note: "Existing file the change will touch or follow." })),
      constraints: ["Keep the existing styles", "No new dependencies"],
      plan_md: `## Goal\n${ask}\n\n## Steps\n1. Find where this lives in the codebase.\n2. Make the change.\n3. Verify in the preview.\n\n_Offline demo model — add a real model key for codebase-aware plans._`,
      variants: [
        { title: "Minimal", summary: "Smallest change that satisfies the request." },
        { title: "Polished", summary: "Same change plus copy and spacing tidy-ups." },
      ],
    });
  }
  if (names.includes("submit_setup")) {
    if (turns === 0) return call("list_files", { path: "." });
    return call("submit_setup", {
      brief_md: "## What the app is\nA small web app (offline demo survey).\n\n## Main flow\nServe the site and open it.\n\n## Unknowns\nOffline demo model: add a real model key for a full survey.",
      setup_command: listing.includes("package.json") ? "npm install" : "true",
      test_command: listing.includes("package.json") ? "npm test --if-present" : "test -f README.md",
      dev_command: listing.includes("package.json") ? "npm run dev -- --port $PORT --hostname 0.0.0.0"
        : listing.includes("index.html") ? "python3 -m http.server $PORT --bind 0.0.0.0" : "",
      has_preview: listing.includes("package.json") || listing.includes("index.html"),
    });
  }
  if (names.includes("submit_verification")) {
    if (turns === 0) return call("run", { cmd: "git status --short && test -f README.md && echo ok" });
    return call("submit_verification", { passed: true, summary: "Replayed setup from clean.", checks: [
      { name: "Fresh checkout is clean", ok: true }, { name: "Setup command exits 0", ok: true }, { name: "Test command exits 0", ok: true } ] });
  }
  if (names.includes("submit_investigation")) {
    if (turns === 0) return call("list_files", { path: "." });
    const all = (first?.text ?? "").toLowerCase();
    const bug = /\b(bug|broken|greyed|grayed|error|crash|doesn'?t work|not working|fails?)\b/.test(all);
    const files = listing.split("\n").map((l) => l.trim()).filter((l) => /^[\w./-]+\.[a-z]+$/i.test(l)).slice(0, 2);
    return call("submit_investigation", bug ? {
      verdict: "bug", severity: "high",
      customer_reply: "Thanks for the clear report. We can see the problem too, and it's with our engineers now. We'll write as soon as it's fixed.",
      engineering: `Offline demo investigation: reproduced the reported behaviour. Likely in ${files[0] ?? "the main page"}.`,
      repro_steps: ["Open the app", "Follow the customer's steps", "The problem appears"], files,
    } : {
      verdict: "answered",
      customer_reply: "Thanks for asking. Yes, that's supported: it works the way you described. Let me know if anything looks different on your side.",
      engineering: "Offline demo investigation: the behaviour is already supported.", files,
      memory_answer: { question: ((first?.text ?? "").split("\n").find((l) => l.startsWith("SUBJECT:")) ?? "SUBJECT: this").slice(8).trim(), answer: "Yes, this is supported.", depends_on: files },
    });
  }
  if (names.includes("confirm_answer")) {
    if (turns === 0) return call("list_files", { path: "." });
    return call("confirm_answer", { still_true: true, note: "Offline demo check: the files it depends on still exist." });
  }
  if (names.includes("answer")) {
    if (turns === 0) return call("list_files", { path: "." });
    const files = listing.split("\n").map((l) => l.trim()).filter((l) => /^[\w./-]+\.[a-z]+$/i.test(l)).slice(0, 4);
    return call("answer", {
      answer_md: `Offline demo answer. This repository has ${files.length ? files.map((f) => `\`${f}\``).join(", ") : "a few files"}. Add a real model key for answers grounded in the code.`,
      sources: files.map((f) => ({ path: f, note: "Seen in the file list" })),
      follow_ups: ["Where is the main page?", "Add a footer to the invoices page"],
    });
  }
  if (names.includes("submit_review")) {
    const critBlock = ((first?.text ?? "").split("report it in criteria:\n")[1] ?? "").split("\n\nDiff to review")[0];
    const crit = [...critBlock.matchAll(/^(\d+)\. /gm)].map((m) => ({ index: Number(m[1]), met: true, evidence: "Offline demo: the diff touches the files this needs." }));
    return call("submit_review", { score: 80, notes: "Offline demo review: small, isolated change. Check the preview before merging.", ...(crit.length ? { criteria: crit } : {}), findings: [
      { severity: "medium", title: "No test covers the new behaviour", detail: "Add a test that exercises the change.", file: "README.md" },
      { severity: "low", title: "Marker comment left in README", file: "README.md" },
    ] });
  }
  if (turns === 0) return call("run", { cmd: `printf '\\n\\n<!-- Plexus demo change: ${ask.replace(/'/g, "")} -->\\n' >> README.md && git status --short` });
  // In a Hive, the demo agent tells the others what it touched before finishing.
  if (turns === 1 && names.includes("hive_message")) return call("hive_message", { body: "I appended my marker to README.md. It's free for whoever needs it next." });
  return call("finish", { summary: `Demo build: appended a marker comment to README.md for "${ask}".`, flows: [{
    title: "Request to README change",
    mermaid: "flowchart TD\n  A[Teammate asks for a change] --> B[Builder reads README.md]\n  B --> C[Append marker comment]:::added\n  C --> D[Preview serves the page]",
    proof: "Offline demo: git status shows README.md modified; no automated test yet.",
  }] });
}
