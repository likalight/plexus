import { and, count, eq, ilike, isNotNull, ne } from "drizzle-orm";
import { db, t } from "@/db";

export type GuideStep = { label: string; done: boolean; href: string };
export type Guide = { id: string; title: string; what: string; example: string[]; steps: GuideStep[] };

/** Workflow checklists whose progress is read from the workspace itself, so they tick off automatically. */
export async function guides(ws: { id: string; slug: string; defaultModel: string }): Promise<Guide[]> {
  const base = `/w/${ws.slug}`;
  const n = async (q: Promise<{ n: number }[]>) => (await q)[0]?.n ?? 0;
  const [repos, ready, keys, approved, prs, members, skills, memory, integ, fromSlack, fromLinear, fromJira, shots, mcp, slackAsks, figmaTasks, pages, fromTeams] = await Promise.all([
    n(db.select({ n: count() }).from(t.repos).where(eq(t.repos.workspaceId, ws.id))),
    n(db.select({ n: count() }).from(t.repos).where(and(eq(t.repos.workspaceId, ws.id), eq(t.repos.setupStatus, "ready")))),
    n(db.select({ n: count() }).from(t.modelKeys).where(eq(t.modelKeys.workspaceId, ws.id))),
    n(db.select({ n: count() }).from(t.plans).innerJoin(t.tasks, eq(t.plans.taskId, t.tasks.id)).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.plans.approved, true)))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), isNotNull(t.tasks.prUrl)))),
    n(db.select({ n: count() }).from(t.members).innerJoin(t.users, eq(t.members.userId, t.users.id)).where(and(eq(t.members.workspaceId, ws.id), isNotNull(t.users.onboardedAt)))),
    n(db.select({ n: count() }).from(t.skills).where(eq(t.skills.workspaceId, ws.id))),
    n(db.select({ n: count() }).from(t.memoryEntries).where(eq(t.memoryEntries.workspaceId, ws.id))),
    db.select({ kind: t.integrations.kind }).from(t.integrations).where(eq(t.integrations.workspaceId, ws.id)),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "slack")))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "linear")))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "jira")))),
    n(db.select({ n: count() }).from(t.artifacts).innerJoin(t.tasks, eq(t.artifacts.taskId, t.tasks.id)).where(and(eq(t.tasks.workspaceId, ws.id), ne(t.artifacts.kind, "diff")))),
    db.select({ name: t.mcpServers.name }).from(t.mcpServers).where(and(eq(t.mcpServers.workspaceId, ws.id), eq(t.mcpServers.enabled, true))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "slack"), eq(t.tasks.kind, "ask")))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), ilike(t.tasks.description, "%figma.com/%")))),
    n(db.select({ n: count() }).from(t.artifacts).innerJoin(t.tasks, eq(t.artifacts.taskId, t.tasks.id)).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.artifacts.kind, "page")))),
    n(db.select({ n: count() }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "teams")))),
  ]);
  const tool = (name: string) => mcp.some((m) => m.name === name);
  const has = (k: string) => integ.some((i) => i.kind === k);
  const modelReady = keys > 0 || ws.defaultModel.startsWith("mock:");

  return [
    {
      id: "first", title: "Ship your first change",
      what: "The whole loop once: Plexus plans a change against your code, builds it in a sandbox, and an engineer merges it.",
      example: ["You write: “Add an Export button to Invoices.”", "The planner asks one question, then shows a plan with two options.", "You approve; a preview link and QA screenshots arrive a few minutes later."],
      steps: [
        { label: "Connect a repository", done: repos > 0, href: `${base}/settings?tab=repos` },
        { label: "Environment verified", done: ready > 0, href: `${base}/tasks` },
        { label: "Add a model key (or use the offline demo model)", done: modelReady, href: `${base}/settings?tab=models` },
        { label: "Approve a plan", done: approved > 0, href: base },
        { label: "Open a pull request", done: prs > 0, href: `${base}/inbox` },
      ],
    },
    {
      id: "qa", title: "Check changes before review",
      what: "Every build gets a preview link, desktop and mobile screenshots, and a readiness score from a reviewer agent.",
      example: ["A build finishes and lands in your Inbox.", "Open the Screenshots tab to see it on a phone and a laptop.", "The reviewer's notes list anything that doesn't match the plan."],
      steps: [
        { label: "Environment verified", done: ready > 0, href: `${base}/tasks` },
        { label: "Get your first QA screenshots", done: shots > 0, href: `${base}/tasks` },
      ],
    },
    {
      id: "team", title: "Work as a team",
      what: "Invite the people who ask for changes and the people who approve them. Shared skills and memory keep every agent on your conventions.",
      example: ["A designer starts a task; an engineer joins the same session.", "Both see each agent step and can steer it mid-build.", "Only approvers can merge."],
      steps: [
        { label: "Invite a teammate", done: members > 1, href: `${base}/settings?tab=team` },
        { label: "Add a skill such as design.md", done: skills > 0, href: `${base}/skills` },
        { label: "Write down one decision in Memory", done: memory > 0, href: `${base}/memory` },
      ],
    },
    {
      id: "slack", title: "Start tasks from Slack",
      what: "Mention the bot in any channel with a request and a task starts; it replies in the thread with the link.",
      example: ["#product: “@Plexus the pricing page typo on mobile”", "A task appears on your board with a plan on the way."],
      steps: [
        { label: "Connect Slack", done: has("slack"), href: `${base}/settings?tab=integrations` },
        { label: "Start a task from Slack", done: fromSlack > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
    {
      id: "linear", title: "Turn Linear issues into tasks",
      what: "New Linear issues, or only the ones with a label you choose, become Plexus tasks with their priority.",
      example: ["Someone files ENG-142 with the label you picked.", "It shows up as a task, already planning."],
      steps: [
        { label: "Connect Linear", done: has("linear"), href: `${base}/settings?tab=integrations` },
        { label: "Receive an issue", done: fromLinear > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
    {
      id: "linear-mention", title: "Ask Plexus from a Linear comment",
      what: "Mention @plexus in a comment on any Linear issue and it starts a task about that issue, then replies in the thread with the link.",
      example: ["ENG-142, Maya comments: “@plexus investigate this.”", "Plexus replies under her comment with the task link.", "The planner reads the code and the issue, and drafts a plan."],
      steps: [
        { label: "Connect Linear with Comment events", done: has("linear"), href: `${base}/settings?tab=integrations` },
        { label: "Mention @plexus in a comment", done: fromLinear > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
    {
      id: "figma", title: "Build from a Figma design",
      what: "Paste a Figma link (or attach a screenshot) and the agents build it with your existing components, then capture the result for side-by-side review.",
      example: ["You write: “Build this settings screen” with a Figma link.", "The planner reads the frame and maps it to your components.", "QA captures the built screen at the same size as the design."],
      steps: [
        { label: "Add the Figma tool for agents", done: tool("figma"), href: `${base}/settings?tab=connections` },
        { label: "Add a design-md skill with your design rules", done: skills > 0, href: `${base}/skills` },
        { label: "Start a task with a Figma link", done: figmaTasks > 0, href: base },
      ],
    },
    {
      id: "slack-data", title: "Answer product and data questions in Slack",
      what: "Ask the bot a question in Slack and it answers in the thread from your code, and from tools like PostHog when you've added them.",
      example: ["#growth: “@Plexus how many users exported invoices last week?”", "It checks the export code and queries PostHog.", "The answer lands in the thread with its sources."],
      steps: [
        { label: "Connect Slack", done: has("slack"), href: `${base}/settings?tab=integrations` },
        { label: "Add a data tool such as PostHog", done: tool("posthog") || tool("datadog") || tool("grafana"), href: `${base}/settings?tab=connections` },
        { label: "Ask a question in Slack", done: slackAsks > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
    {
      id: "reports", title: "Get written reports on a change",
      what: "Ask for a write-up (try “/qa-review” in a task) and the agent publishes a page on the task: what it checked, what worked, and what it couldn't tell.",
      example: ["On a task in review, you write: “/qa-review please.”", "The reviewer proves the change works and publishes a page.", "Open it from the Proof tab and share it with the team."],
      steps: [
        { label: "Environment verified", done: ready > 0, href: `${base}/tasks` },
        { label: "Get your first page", done: pages > 0, href: `${base}/tasks` },
      ],
    },
    {
      id: "teams", title: "Start tasks from Microsoft Teams",
      what: "@mention Plexus in a Teams channel with a request and a task starts; it replies in the thread with the link.",
      example: ["#support: “@Plexus the invoice PDF cuts off long addresses”", "Plexus replies with the task link and starts planning."],
      steps: [
        { label: "Connect Microsoft Teams", done: has("teams"), href: `${base}/settings?tab=integrations` },
        { label: "Start a task from Teams", done: fromTeams > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
    {
      id: "jira", title: "Turn Jira issues into tasks",
      what: "New Jira issues become tasks, with priority mapped from Jira.",
      example: ["PROJ-3 is created in Jira.", "It appears on your board and the planner starts reading the code."],
      steps: [
        { label: "Connect Jira", done: has("jira"), href: `${base}/settings?tab=integrations` },
        { label: "Receive an issue", done: fromJira > 0, href: `${base}/settings?tab=integrations` },
      ],
    },
  ];
}
