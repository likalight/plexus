/** Agent settings shared by the server and the browser (no database imports here). */
export const MODES = ["plan", "request", "allow", "full"] as const;
export type Mode = (typeof MODES)[number];
export const MODE_INFO: Record<Mode, { label: string; hint: string }> = {
  plan: { label: "Plan", hint: "Plans only, no edits" },
  request: { label: "Request", hint: "Asks before every action" },
  allow: { label: "Allow", hint: "Edits files, asks before commands" },
  full: { label: "Full", hint: "Runs anything, no prompts" },
};
export const EFFORTS = ["low", "medium", "high"] as const;
export type Effort = (typeof EFFORTS)[number];

const NAMES = ["Wren", "Moss", "Tern", "Pike", "Quill", "Fern", "Rook", "Lark", "Sable", "Ember", "Juno", "Kestrel", "Linnet", "Marlo", "Nyx", "Orla", "Piper", "Rue", "Sage", "Tamsin"];

/**
 * A stable name for the agent doing one kind of work on one task, so the team can say "Wren is writing the tests".
 * The same task and role always get the same name; the roles on a task get different names.
 */
export function agentName(taskId: string, role: string) {
  const roleIdx = ["plan", "build", "review", "qa", "setup", "verify", "ask"].indexOf(role);
  let h = 0;
  for (const c of taskId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return NAMES[(h + Math.max(0, roleIdx) * 7) % NAMES.length];
}

/** Names for a task's Hive agents: distinct from each other and from the task's planner, builder, reviewer and QA. */
export function hiveNames(taskId: string, n: number) {
  const taken = new Set(["plan", "build", "review", "qa"].map((r) => agentName(taskId, r)));
  let h = 0;
  for (const c of taskId) h = (h * 17 + c.charCodeAt(0)) >>> 0;
  const out: string[] = [];
  for (let i = 0; out.length < n && i < NAMES.length * 2; i++) {
    const name = NAMES[(h + i * 3) % NAMES.length];
    if (!taken.has(name) && !out.includes(name)) out.push(name);
  }
  return out;
}

export const HIVE_MAX = 4;
