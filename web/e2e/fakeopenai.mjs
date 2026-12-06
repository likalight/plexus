// A tiny OpenAI-compatible endpoint: answers with the first tool it is offered, so a run can finish.
import { createServer } from "node:http";
let calls = 0;
createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => {
    if (req.url === "/calls") { res.end(String(calls)); return; }
    calls++;
    const j = JSON.parse(b || "{}");
    if (String(j.model).includes("flaky")) { res.statusCode = 500; res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ error: { message: "flaky model is down" } })); return; }
    const tools = (j.tools ?? []).map((t) => t.function.name);
    const pick = ["answer", "submit_plan", "submit_review", "finish"].find((n) => tools.includes(n)) ?? tools[0];
    const task = (j.messages ?? []).map((m) => m.content ?? "").join("\n").match(/TASK: (.*)/)?.[1] ?? "x";
    if (tools.includes("finish") && tools.includes("run") && !(j.messages ?? []).some((m) => m.role === "tool")) {
      const cmd = `printf '\\n\\n<!-- Plexus demo change: ${task.replace(/'/g, "")} -->\\n' >> README.md`;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "x", model: j.model, choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null,
        tool_calls: [{ id: `c${calls}`, type: "function", function: { name: "run", arguments: JSON.stringify({ cmd }) } }] } }], usage: { prompt_tokens: 40, completion_tokens: 20 } }));
      return;
    }
    const args = pick === "answer" ? { answer_md: `Own-model answer from ${j.model}: the main page is app/page.tsx.`, sources: [{ path: "app/page.tsx" }], follow_ups: [] } : pick === "finish" ? { summary: "Own-model build done." } : {};
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "x", model: j.model, choices: [{ index: 0, finish_reason: "tool_calls", message: { role: "assistant", content: null,
      tool_calls: [{ id: `c${calls}`, type: "function", function: { name: pick, arguments: JSON.stringify(args) } }] } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }));
  });
}).listen(8788, () => console.log("fake openai on 8788"));
