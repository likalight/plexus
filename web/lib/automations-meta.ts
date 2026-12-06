/** Client-safe automation constants. */
export const EVENTS = [
  { id: "task.merged", label: "A pull request is merged" },
  { id: "run.failed", label: "An agent run fails" },
  { id: "inbound.slack", label: "Someone mentions Plexus in Slack" },
  { id: "inbound.linear", label: "A Linear issue is created" },
  { id: "inbound.jira", label: "A Jira issue is created" },
  { id: "inbound.gitlab", label: "A GitLab issue is opened" },
  { id: "inbound.telegram", label: "Someone messages the Telegram bot" },
  { id: "inbound.teams", label: "Someone mentions Plexus in Microsoft Teams" },
] as const;
export type EventId = (typeof EVENTS)[number]["id"];

export const TEMPLATES = [
  { name: "Weekly dependency check", trigger: "schedule", every: "week", weekday: 1, atHour: 9, mode: "plan",
    prompt: "Check for outdated or vulnerable dependencies. Plan the safest upgrades, grouped so each can ship on its own, and note anything that needs a human decision." },
  { name: "Changelog after merge", trigger: "event", event: "task.merged", mode: "task",
    prompt: "Add a short, user-facing entry for the merged change to CHANGELOG.md (create it if missing). Plain language, no internal jargon." },
  { name: "Triage new issues", trigger: "event", event: "inbound.linear", mode: "plan",
    prompt: "Triage the new issue: find where it lives in the codebase, estimate size and risk, and plan a fix. Ask nothing; list open questions in the plan." },
  { name: "Daily UX sweep", trigger: "schedule", every: "weekday", atHour: 10, mode: "plan",
    prompt: "Walk the main user flow and plan small fixes for rough edges: copy, spacing, empty states and error messages. Keep each fix small." },
] as const;

