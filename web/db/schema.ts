import {
  pgTable, text, timestamp, uuid, integer, jsonb, boolean, primaryKey, index, uniqueIndex, pgEnum,
} from "drizzle-orm/pg-core";

export type Area = "product" | "design" | "engineering";
export type PlanQuestion = { id: string; tag?: string; area?: Area; title: string; prompt: string; options: { label: string; detail?: string; recommended?: boolean }[] };
export type Answer = { value: string; letter?: string; by: string; byName: string; at: string };
export type Severity = "critical" | "high" | "medium" | "low";
export type Finding = { severity: Severity; title: string; detail?: string; file?: string };
/** Hive: several named agents build one task together toward a shared goal. */
export type Hive = { on: boolean; cap: number; goal: string; criteria: { text: string; met: boolean | null; evidence?: string }[] };
export type CliState = { seg: number; offset: number; sessionId?: string | null; result?: string | null; pid?: boolean; answered?: string[] };
export type Rules = {
  /** Lock Merge for these roles until the review agent passes on the latest build. */
  reviewGate?: { roles: ("builder" | "approver" | "admin")[]; people?: string[]; block: Severity[]; freshPerBuild: boolean; skill?: string | null };
  /** Agents on a task stop once its runs have used this many model tokens (input + output). */
  tokenCap?: number | null;
  /** People in these roles request a PR; an approver opens it. */
  prApproval?: ("builder" | "approver" | "admin")[];
  /** Named people who also request a PR instead of opening it. */
  prApprovalPeople?: string[];
  /** Let read-only agents (planner, reviewer, Ask) run shell commands. Off = read, list and search only. */
  readOnlyShell?: boolean;
  /** Who agent commits are attributed to. */
  commitAs?: "launcher" | "agent";
  /** Keep the built-in agent's full conversations so they can be exported as fine-tuning data. Default on. */
  keepTraces?: boolean;
  /** "Auto" model: send each run to the workspace's own model or a frontier model. */
  routing?: Routing;
};
export type RouteKind = "ask" | "plan" | "build" | "bigBuild" | "review" | "qa" | "setup";
export type Routing = {
  /** The cheaper or private model, usually "custom:<model>" on the workspace's own endpoint. */
  own: string;
  /** The model hard work goes to, and what a failed run falls back to. */
  frontier: string;
  /** Which model handles each kind of run. bigBuild = builds the planner sized L or XL. */
  byKind: Partial<Record<RouteKind, "own" | "frontier">>;
  /** When the own model errors or can't finish, hand the run to the frontier model. */
  fallback: boolean;
};
export type PlanBrief = { title?: string; context?: string; motivation?: string; grounding?: { path: string; note: string }[]; constraints?: string[] };

const ts = () => timestamp({ withTimezone: true, mode: "date" });
const created = () => ts().notNull().defaultNow();

export const roleEnum = pgEnum("role", ["builder", "approver", "admin"]);
export const taskStatusEnum = pgEnum("task_status", ["planning", "in_progress", "in_review", "done", "cancelled"]);
export const priorityEnum = pgEnum("priority", ["high", "medium", "low"]);
export const runKindEnum = pgEnum("run_kind", ["plan", "build", "review", "qa", "setup", "verify", "ask", "snapshot"]);
export const runStatusEnum = pgEnum("run_status", ["queued", "running", "done", "failed", "cancelled"]);
export const authorEnum = pgEnum("author", ["user", "agent", "system"]);

// ---------- Auth.js ----------
export const users = pgTable("users", {
  id: text().primaryKey().$defaultFn(() => crypto.randomUUID()),
  name: text(),
  email: text().unique(),
  emailVerified: ts(),
  image: text(),
  onboardingRole: text("onboarding_role"),
  /** Personal settings that follow the account across devices. */
  prefs: jsonb().$type<{ autoFollowUps?: boolean; sizeBadges?: boolean; cardActivity?: boolean; flatColumns?: boolean; taskIcons?: boolean; density?: "compact" | "standard" }>().notNull().default({}),
  onboardedAt: ts(),
  createdAt: created(),
});

export const accounts = pgTable("accounts", {
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  type: text().notNull(),
  provider: text().notNull(),
  providerAccountId: text().notNull(),
  refresh_token: text(),
  access_token: text(),
  expires_at: integer(),
  token_type: text(),
  scope: text(),
  id_token: text(),
  session_state: text(),
}, (t) => [primaryKey({ columns: [t.provider, t.providerAccountId] })]);

export const sessions = pgTable("sessions", {
  sessionToken: text().primaryKey(),
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  expires: ts().notNull(),
});

export const verificationTokens = pgTable("verification_tokens", {
  identifier: text().notNull(),
  token: text().notNull(),
  expires: ts().notNull(),
}, (t) => [primaryKey({ columns: [t.identifier, t.token] })]);

// ---------- Product ----------
export const workspaces = pgTable("workspaces", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  taskPrefix: text("task_prefix").notNull().default("TDM"),
  taskCounter: integer("task_counter").notNull().default(0),
  defaultModel: text("default_model").notNull().default("anthropic:claude-sonnet-5-5"),
  rules: jsonb().$type<Rules>().notNull().default({}),
  /** The person who created it: can't be removed or demoted, and is the only one who can archive it. */
  ownerId: text("owner_id"),
  /** A small square picture, stored inline as a data URL. */
  avatar: text(),
  archived: boolean().notNull().default(false),
  /** SUP-n numbering for support tickets. */
  supportCounter: integer("support_counter").notNull().default(0),
  /** Secret in the public help-widget and inbound-email addresses. */
  supportToken: text("support_token").unique(),
  /** Secret in the team join link (/join/<code>); null when the link is off. */
  joinCode: text("join_code").unique(),
  /** Role given to people who join with the link. */
  joinRole: roleEnum("join_role").notNull().default("approver"),
  /** Billing plan on the hosted service: free | pro. Sets the daily agent-run limit. */
  plan: text().notNull().default("free"),
  stripeCustomerId: text("stripe_customer_id"),
  stripeSubscriptionId: text("stripe_subscription_id"),
  planRenewsAt: ts(),
  createdAt: created(),
});

export const projects = pgTable("projects", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  color: text().notNull().default("#a3a39b"),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.name)]);

export const planStars = pgTable("plan_stars", {
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.taskId] })]);

export const members = pgTable("members", {
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  role: roleEnum().notNull().default("builder"),
  /** Which plan questions land with this person. */
  discipline: text().$type<Area>().notNull().default("engineering"),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index().on(t.userId)]);

export const repos = pgTable("repos", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  provider: text().notNull().default("github"),
  fullName: text("full_name").notNull(), // owner/name
  defaultBranch: text("default_branch").notNull().default("main"),
  image: text().notNull().default("node:22-bookworm"),
  setupScript: text("setup_script").notNull().default("npm install"),
  devCommand: text("dev_command").notNull().default("npm run dev -- --port $PORT --hostname 0.0.0.0"),
  previewPort: integer("preview_port").notNull().default(3000),
  envEnc: text("env_enc"), // encrypted JSON of env vars
  previewData: text("preview_data").notNull().default("sample"), // sample | real
  setupNotes: text("setup_notes"),
  testCommand: text("test_command").notNull().default(""),
  setupBrief: text("setup_brief"), // findings brief written by the setup agent
  hasPreview: boolean("has_preview").notNull().default(true),
  setupStatus: text("setup_status").notNull().default("pending"), // pending | surveying | verifying | ready | failed
  verification: jsonb().$type<{ name: string; ok: boolean; detail?: string }[]>().notNull().default([]),
  /** Prebuilt base sandbox: the repo cloned with setup already run. New task sandboxes start from it. */
  snapshotId: text("snapshot_id"),
  snapshotStatus: text("snapshot_status").notNull().default("none"), // none | building | ready | failed
  snapshotAt: ts(),
  snapshotOf: text("snapshot_of"), // the setup command the snapshot was built with; a change makes it stale
  /** Extra processes started before the preview, e.g. an API server. */
  services: jsonb().$type<{ name: string; command: string }[]>().notNull().default([]),
  /** sha256 of the preview password; previews ask for it before showing anything. */
  previewPasswordHash: text("preview_password_hash"),
  previewLinksOnPr: boolean("preview_links_on_pr").notNull().default(true),
  /** Extra instructions every agent on this repo gets. */
  agentInstructions: text("agent_instructions").notNull().default(""),
  /** standard | large: compute for this repo's sandboxes. */
  sandboxSize: text("sandbox_size").notNull().default("standard"),
  /** Other repos checked out read-only next to this one, as "provider:owner/name". */
  referenceRepos: jsonb("reference_repos").$type<string[]>().notNull().default([]),
  /** Claude Code tools read-only agents may use; empty means the default set. */
  readOnlyTools: text("read_only_tools").notNull().default(""),
  createdAt: created(),
}, (t) => [index().on(t.workspaceId), uniqueIndex().on(t.workspaceId, t.fullName)]);

export const tasks = pgTable("tasks", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  repoId: uuid().references(() => repos.id, { onDelete: "set null" }),
  number: integer().notNull(),
  title: text().notNull(),
  description: text().notNull().default(""),
  status: taskStatusEnum().notNull().default("planning"),
  priority: priorityEnum().notNull().default("medium"),
  labels: jsonb().$type<string[]>().notNull().default([]),
  kind: text().notNull().default("change"), // change | setup | ask
  source: text().notNull().default("web"), // web | slack | linear | jira | health
  sourceRef: text("source_ref"),
  model: text(),
  branch: text(),
  prNumber: integer("pr_number"),
  prUrl: text("pr_url"),
  prState: text("pr_state"), // open | merged | closed | reverted
  prRequestedBy: text("pr_requested_by"), // a builder asked for a PR; waiting for an approver
  mergeSha: text("merge_sha"),
  revertPrUrl: text("revert_pr_url"),
  /** Idle sandboxes are saved as a snapshot and stopped; the next use resumes from it. */
  pausedSnapshotId: text("paused_snapshot_id"),
  /** Commit the latest build started from, and the change it produced: what an eval replays and grades against. */
  baseSha: text("base_sha"),
  lastDiff: text("last_diff"),
  /** Files this task's agents have written or changed so far: what overlap warnings and teammates' agents see. */
  touchedFiles: jsonb("touched_files").$type<string[]>().notNull().default([]),
  /** What the task's agents may do without asking: plan (no edits) | request (ask before every action) | allow (edits free, ask before commands) | full. */
  agentMode: text("agent_mode").notNull().default("full"),
  /** How hard the agents think: low | medium | high. */
  effort: text().notNull().default("medium"),
  hive: jsonb().$type<Hive | null>(),
  archived: boolean().notNull().default(false),
  /** Rough size the planner gives the change: S, M, L or XL. */
  size: text(),
  projectId: uuid("project_id"),
  /** Images attached when the task was created (artifact paths). */
  images: jsonb().$type<string[]>().notNull().default([]),
  previewUrl: text("preview_url"),
  sandboxId: text("sandbox_id"),
  readinessScore: integer("readiness_score"),
  reviewNotes: text("review_notes"),
  costCents: integer("cost_cents").notNull().default(0),
  createdBy: text().references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.number), index().on(t.workspaceId, t.status)]);

export const plans = pgTable("plans", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  version: integer().notNull(),
  bodyMd: text("body_md").notNull(),
  variants: jsonb().$type<{ title: string; summary: string; html?: string }[]>().notNull().default([]),
  brief: jsonb().$type<PlanBrief | null>(),
  chosenVariant: integer("chosen_variant"),
  approved: boolean().notNull().default(false),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.taskId, t.version)]);

export const messages = pgTable("messages", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  author: authorEnum().notNull(),
  userId: text().references(() => users.id, { onDelete: "set null" }),
  body: text().notNull(),
  consumedByRun: uuid("consumed_by_run"),
  /** Structured payloads, e.g. { questions: [...] } when the planner asks the team something. */
  meta: jsonb().$type<{ questions?: PlanQuestion[]; answers?: Record<string, Answer>; answered?: boolean; sources?: { path: string; note?: string }[]; followUps?: string[]; reviewFollowUp?: { reviewId: string; auto: boolean } } | null>(),
  createdAt: created(),
}, (t) => [index().on(t.taskId, t.createdAt)]);

export const agentRuns = pgTable("agent_runs", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  kind: runKindEnum().notNull(),
  status: runStatusEnum().notNull().default("queued"),
  model: text().notNull(),
  error: text(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  startedAt: ts(),
  heartbeatAt: ts(),
  finishedAt: ts(),
  /** How many times a runner has picked this run up (a killed runner puts it back in the queue). */
  attempts: integer().notNull().default(0),
  /** What the task asked for when it differs from what ran, e.g. "auto:hybrid" routed to a concrete model. */
  requestedModel: text("requested_model"),
  /** Progress of a run that outlives one runner call, e.g. a coding agent running in the sandbox. */
  state: jsonb().$type<CliState | null>(),
  /** A Hive agent's name and its share of the work. Lane runs on one task may run at the same time. */
  lane: text(),
  brief: text(),
  createdAt: created(),
}, (t) => [index().on(t.status, t.createdAt), index().on(t.taskId)]);

/** What Hive agents say to each other (and to everyone, when toName is null). */
export const hiveMessages = pgTable("hive_messages", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  fromName: text("from_name").notNull(),
  toName: text("to_name"),
  body: text().notNull(),
  createdAt: created(),
}, (t) => [index().on(t.taskId, t.createdAt)]);

/** Each person's own AI subscription, used for the runs they start (takes precedence over workspace keys). */
export const userCredentials = pgTable("user_credentials", {
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: text().notNull(), // claude (setup token) | codex (ChatGPT auth.json)
  secretEnc: text("secret_enc").notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.userId, t.provider] })]);

/** One-time codes for the "connect your laptop" command, which finds Claude Code / Codex and links that person's plan. */
export const connectCodes = pgTable("connect_codes", {
  code: text().primaryKey(),
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: ts().notNull(),
  usedAt: ts(),
  /** What the command found and linked, e.g. ["claude", "codex"]. */
  linked: jsonb().$type<string[]>(),
  createdAt: created(),
});

/** An agent asking the team before it acts (permission modes Request and Allow). Any member can answer. */
export const approvals = pgTable("approvals", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  runId: uuid().references(() => agentRuns.id, { onDelete: "cascade" }),
  /** The agent's own id for the request (coding agents' hook files), so it's recorded once. */
  externalKey: text("external_key"),
  kind: text().notNull(), // edit | command
  summary: text().notNull(),
  detail: text(),
  status: text().notNull().default("pending"), // pending | approved | denied | expired
  decidedBy: text().references(() => users.id, { onDelete: "set null" }),
  decidedAt: ts(),
  createdAt: created(),
}, (t) => [index().on(t.taskId, t.status), uniqueIndex().on(t.runId, t.externalKey)]);

/* ---------- Support and product memory ---------- */
export type TicketStatus = "new" | "waiting" | "investigating" | "escalated" | "solved";
export type TicketTriage = { summary?: string; answerId?: string | null; confidence?: number; duplicateOf?: string | null; reason?: string };
export type Investigation = {
  verdict: "answered" | "bug" | "feature" | "needs_info";
  customerReply: string;
  engineering: string;
  steps: string[];
  files: string[];
  severity?: Severity;
  answer?: { question: string; answer: string; dependsOn: string[] } | null;
};
export type AnswerSource = { kind: "ticket" | "task" | "pr" | "decision" | "code" | "ask" | "manual"; label: string; href?: string };

/** A customer question or problem, from the app, the help widget, email or Slack. */
export const tickets = pgTable("tickets", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  number: integer().notNull(),
  subject: text().notNull(),
  channel: text().notNull().default("web"), // web | widget | email | slack | api
  customerName: text("customer_name"),
  customerEmail: text("customer_email"),
  customerOrg: text("customer_org"),
  status: text().$type<TicketStatus>().notNull().default("new"),
  category: text(), // question | bug | feature | billing | other
  severity: text().$type<Severity>(),
  triage: jsonb().$type<TicketTriage>().notNull().default({}),
  /** Triage runs in the background: queued → running → done | failed. */
  triageStatus: text("triage_status"),
  triageAttempts: integer("triage_attempts").notNull().default(0),
  triageHeartbeat: ts(),
  draftReply: text("draft_reply"),
  /** The hidden task whose read-only agent investigated this ticket. */
  investigationTaskId: uuid("investigation_task_id"),
  investigation: jsonb().$type<Investigation | null>(),
  /** The task engineering is fixing it in, once escalated. */
  taskId: uuid("task_id"),
  duplicateOfId: uuid("duplicate_of_id"),
  /** Secret for the customer's own view of the conversation (help widget). */
  publicKey: text("public_key").notNull().$defaultFn(() => crypto.randomUUID().replace(/-/g, "")),
  sourceRef: text("source_ref"),
  firstResponseAt: ts(),
  solvedAt: ts(),
  createdAt: created(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.number), index().on(t.workspaceId, t.status), index().on(t.triageStatus)]);

export const ticketMessages = pgTable("ticket_messages", {
  id: uuid().primaryKey().defaultRandom(),
  ticketId: uuid().notNull().references(() => tickets.id, { onDelete: "cascade" }),
  author: text().notNull(), // customer | team | agent | system
  userId: text().references(() => users.id, { onDelete: "set null" }),
  body: text().notNull(),
  /** Internal notes are never shown to the customer. */
  internal: boolean().notNull().default(false),
  /** How a team reply reached the customer: email | slack | widget. */
  delivered: text(),
  createdAt: created(),
}, (t) => [index().on(t.ticketId, t.createdAt)]);

/**
 * Product memory: one verified answer about how the product behaves, with where it came from and the code
 * it depends on. Reused only while that code hasn't changed; otherwise it's re-checked first.
 */
export const answers = pgTable("answers", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  question: text().notNull(),
  answer: text().notNull(),
  status: text().notNull().default("verified"), // verified | stale | checking | outdated
  sources: jsonb().$type<AnswerSource[]>().notNull().default([]),
  dependsOn: jsonb("depends_on").$type<string[]>().notNull().default([]),
  verifiedAt: ts(),
  /** Why it went stale, or what the last check found. */
  note: text(),
  uses: integer().notNull().default(0),
  /** The hidden task whose agent re-checks it against the code. */
  checkTaskId: uuid("check_task_id"),
  createdBy: text().references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
  updatedAt: ts().notNull().defaultNow(),
}, (t) => [index().on(t.workspaceId, t.status)]);

/** The built-in agent's full conversation for one run: the raw material for fine-tuning a workspace's own model. */
export const traces = pgTable("traces", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  runId: uuid().notNull(),
  kind: text().notNull(),
  model: text().notNull(),
  system: text().notNull(),
  messages: jsonb().$type<unknown[]>().notNull(),
  tools: jsonb().$type<unknown[]>().notNull(),
  turns: integer().notNull().default(0),
  createdAt: created(),
}, (t) => [index().on(t.workspaceId, t.createdAt)]);

/** One eval: replaying a set of past tasks with a candidate model and grading the results. */
export const evals = pgTable("evals", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  model: text().notNull(),
  judgeModel: text("judge_model").notNull(),
  status: text().notNull().default("queued"), // queued | running | done | cancelled
  createdBy: text(),
  createdAt: created(),
  finishedAt: ts(),
}, (t) => [index().on(t.workspaceId, t.createdAt)]);

export const evalCases = pgTable("eval_cases", {
  id: uuid().primaryKey().defaultRandom(),
  evalId: uuid().notNull().references(() => evals.id, { onDelete: "cascade" }),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  status: text().notNull().default("queued"), // queued | running | done | failed | cancelled
  attempts: integer().notNull().default(0),
  heartbeatAt: ts(),
  /** 0-100 from the judge: how well the candidate's change matches what the team shipped. */
  score: integer(),
  /** The repo's test command after the candidate's change: true, false, or null when there's no test command. */
  testsPassed: boolean("tests_passed"),
  finished: boolean().notNull().default(false),
  note: text(),
  diff: text(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  turns: integer().notNull().default(0),
  durationMs: integer("duration_ms"),
  error: text(),
  createdAt: created(),
}, (t) => [index().on(t.status, t.createdAt), index().on(t.evalId)]);

export const runSteps = pgTable("run_steps", {
  id: uuid().primaryKey().defaultRandom(),
  runId: uuid().notNull().references(() => agentRuns.id, { onDelete: "cascade" }),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  kind: text().notNull(), // read | edit | run | test | note | think
  summary: text().notNull(),
  detail: text(),
  ok: boolean().notNull().default(true),
  createdAt: created(),
}, (t) => [index().on(t.taskId, t.createdAt)]);

export const artifacts = pgTable("artifacts", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  kind: text().notNull(), // screenshot | video | flow
  label: text().notNull().default(""),
  path: text().notNull(), // relative to ARTIFACT_DIR ("" for inline artifacts)
  /** Inline content, e.g. a Mermaid chart for a flow artifact. */
  body: text(),
  /** What proves the artifact, e.g. tests covering a flow. */
  note: text(),
  runId: uuid(),
  createdAt: created(),
}, (t) => [index().on(t.taskId)]);

export const skills = pgTable("skills", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  bodyMd: text("body_md").notNull().default(""),
  updatedBy: text().references(() => users.id, { onDelete: "set null" }),
  updatedAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.name)]);

export const memoryEntries = pgTable("memory_entries", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  title: text().notNull(),
  bodyMd: text("body_md").notNull(),
  createdBy: text().references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [index().on(t.workspaceId)]);

export const modelKeys = pgTable("model_keys", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  provider: text().notNull(), // anthropic | openai | openrouter
  keyEnc: text("key_enc").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.provider)]);

export const integrations = pgTable("integrations", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  kind: text().notNull(), // slack | linear | jira
  configEnc: text("config_enc").notNull(), // encrypted JSON (tokens, secrets, channel)
  inboundToken: text("inbound_token").notNull().unique(),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.kind)]);

export const inboundEvents = pgTable("inbound_events", {
  id: uuid().primaryKey().defaultRandom(),
  source: text().notNull(),
  externalId: text("external_id").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.source, t.externalId)]);

export const auditEvents = pgTable("audit_events", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  actorId: text().references(() => users.id, { onDelete: "set null" }),
  actorLabel: text("actor_label").notNull(),
  action: text().notNull(),
  taskId: uuid().references(() => tasks.id, { onDelete: "set null" }),
  meta: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, (t) => [index().on(t.workspaceId, t.createdAt)]);

/** Who has a task open (heartbeat from the task page's polling). */
export const taskViewers = pgTable("task_viewers", {
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  name: text().notNull(),
  seenAt: ts().notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.taskId, t.userId] })]);

/** One review-agent pass over a build. Merge rules read the latest one. */
export const reviews = pgTable("reviews", {
  id: uuid().primaryKey().defaultRandom(),
  taskId: uuid().notNull().references(() => tasks.id, { onDelete: "cascade" }),
  runId: uuid().notNull(),
  buildRunId: uuid(), // the build this review looked at
  skill: text(),
  score: integer().notNull().default(0),
  findings: jsonb().$type<Finding[]>().notNull().default([]),
  createdAt: created(),
}, (t) => [index().on(t.taskId, t.createdAt)]);

/** Agent runs that start on a schedule or when something happens. */
export const automations = pgTable("automations", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  prompt: text().notNull(),
  trigger: text().notNull(), // schedule | event
  every: text(), // hour | day | weekday | week
  atHour: integer("at_hour"), // 0-23, workspace time = UTC+offset
  weekday: integer(), // 0=Sun
  tzOffset: integer("tz_offset").notNull().default(0), // minutes east of UTC
  event: text(), // task.merged | run.failed | inbound.slack | inbound.linear | inbound.jira
  mode: text().notNull().default("plan"), // plan | task
  enabled: boolean().notNull().default(true),
  nextRunAt: ts(),
  lastRunAt: ts(),
  runCount: integer("run_count").notNull().default(0),
  createdBy: text().references(() => users.id, { onDelete: "set null" }),
  createdAt: created(),
}, (t) => [index().on(t.workspaceId), index().on(t.enabled, t.nextRunAt)]);

/** Personal access tokens for the Plexus MCP server (Claude Desktop, Cursor and other MCP clients). */
export const apiTokens = pgTable("api_tokens", {
  id: uuid().primaryKey().defaultRandom(),
  userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: ts(),
  lastUsedAt: ts(),
  createdAt: created(),
}, (t) => [index().on(t.userId)]);

/** Remote MCP servers agents can use while they work (Sentry, Notion, Linear…). */
export const mcpServers = pgTable("mcp_servers", {
  id: uuid().primaryKey().defaultRandom(),
  workspaceId: uuid().notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  name: text().notNull(), // short id, e.g. sentry
  url: text().notNull(),
  headersEnc: text("headers_enc"), // encrypted JSON of headers, e.g. Authorization
  enabled: boolean().notNull().default(true),
  createdAt: created(),
}, (t) => [uniqueIndex().on(t.workspaceId, t.name)]);
