/**
 * Plexus's own MCP server: lets Claude Desktop, Cursor and other MCP clients work with a workspace.
 * Streamable HTTP, JSON responses. Auth: a personal access token (Settings → You), scoped to one workspace.
 */
import { createHash } from "node:crypto";
import { and, desc, eq, ilike, or } from "drizzle-orm";
import { searchAnswers } from "./support";
import { db, t } from "@/db";
import { createTask } from "./tasks";

export const hashToken = (tok: string) => createHash("sha256").update(tok).digest("hex");

export async function authenticate(req: Request) {
  const tok = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!tok.startsWith("tdm_")) return null;
  const [row] = await db.select().from(t.apiTokens).where(eq(t.apiTokens.tokenHash, hashToken(tok)));
  if (!row || (row.expiresAt && row.expiresAt < new Date())) return null;
  const [m] = await db.select().from(t.members).where(and(eq(t.members.workspaceId, row.workspaceId), eq(t.members.userId, row.userId)));
  if (!m) return null;
  await db.update(t.apiTokens).set({ lastUsedAt: new Date() }).where(eq(t.apiTokens.id, row.id));
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, row.workspaceId));
  const [user] = await db.select().from(t.users).where(eq(t.users.id, row.userId));
  return { ws, user, role: m.role };
}

const str = { type: "string" } as const;
export const TOOLS = [
  { name: "list_tasks", description: "List recent tasks in the workspace, optionally by status (planning, in_progress, in_review, done).", inputSchema: { type: "object", properties: { status: str } } },
  { name: "get_task", description: "Get a task by key (e.g. TDM-12): status, plan, review notes, preview and PR links.", inputSchema: { type: "object", properties: { key: str }, required: ["key"] } },
  { name: "create_task", description: "Start a task from a plain-English request. Agents plan it; mode 'plan' waits for the team to refine the plan.", inputSchema: { type: "object", properties: { prompt: str, mode: { type: "string", enum: ["task", "plan"] } }, required: ["prompt"] } },
  { name: "ask", description: "Ask a question about the codebase. A read-only agent answers from the code; waits up to 45 seconds, else returns a link to the thread.", inputSchema: { type: "object", properties: { question: str }, required: ["question"] } },
  { name: "search_memory", description: "Search product memory (verified answers about how the product behaves, with sources and freshness) and the team's notes on decisions and conventions.", inputSchema: { type: "object", properties: { query: str }, required: ["query"] } },
  { name: "add_memory", description: "Save a decision or convention to team memory.", inputSchema: { type: "object", properties: { title: str, body: str }, required: ["title", "body"] } },
];

type Ctx = NonNullable<Awaited<ReturnType<typeof authenticate>>>;
const appUrl = () => process.env.APP_URL ?? "";
const text = (s: string) => ({ content: [{ type: "text", text: s }] });

export async function callTool(ctx: Ctx, name: string, args: Record<string, unknown>) {
  const { ws, user, role } = ctx;
  const key = (n: number) => `${ws.taskPrefix}-${n}`;
  const link = (n: number) => `${appUrl()}/w/${ws.slug}/t/${n}`;
  switch (name) {
    case "list_tasks": {
      const where = args.status ? and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.status, String(args.status) as "planning")) : eq(t.tasks.workspaceId, ws.id);
      const rows = (await db.select().from(t.tasks).where(where).orderBy(desc(t.tasks.updatedAt)).limit(30)).filter((r) => r.kind === "change");
      return text(rows.map((r) => `${key(r.number)} · ${r.status} · ${r.title}`).join("\n") || "No tasks.");
    }
    case "get_task": {
      const n = Number(String(args.key ?? "").split("-").pop());
      const [r] = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.number, n)));
      if (!r) return text("No task with that key.");
      const [plan] = await db.select().from(t.plans).where(eq(t.plans.taskId, r.id)).orderBy(desc(t.plans.version)).limit(1);
      return text([`${key(r.number)}: ${r.title}`, `Status: ${r.status}`, r.previewUrl && `Preview: ${r.previewUrl}`, r.prUrl && `PR: ${r.prUrl}`,
        r.readinessScore != null && `Readiness: ${r.readinessScore}/100`, plan && `Plan v${plan.version}:\n${plan.bodyMd}`, r.reviewNotes && `Review:\n${r.reviewNotes}`, `Open: ${link(r.number)}`].filter(Boolean).join("\n"));
    }
    case "create_task": {
      if (role === undefined) return text("Not allowed.");
      const prompt = String(args.prompt ?? "").trim();
      if (prompt.length < 3) return text("Describe the change in a sentence or more.");
      const { task } = await createTask({ workspaceId: ws.id, title: prompt.split("\n")[0].slice(0, 90), description: prompt,
        labels: args.mode === "plan" ? ["plan"] : [], createdBy: user.id, actorLabel: `${user.name ?? user.email} via MCP`, source: "mcp" });
      return text(`Created ${key(task.number)}. Agents are planning it: ${link(task.number)}`);
    }
    case "ask": {
      const q = String(args.question ?? "").trim();
      const { task } = await createTask({ workspaceId: ws.id, title: q.slice(0, 90), description: q, kind: "ask", labels: ["ask"], createdBy: user.id, actorLabel: `${user.name ?? user.email} via MCP`, source: "mcp" });
      const until = Date.now() + 45_000;
      while (Date.now() < until) {
        await new Promise((r) => setTimeout(r, 3000));
        const [a] = await db.select().from(t.messages).where(and(eq(t.messages.taskId, task.id), eq(t.messages.author, "agent"))).limit(1);
        if (a) return text(`${a.body}${a.meta?.sources?.length ? `\n\nSources: ${a.meta.sources.map((x) => x.path).join(", ")}` : ""}\n\nThread: ${link(task.number)}`);
      }
      return text(`Still working on it. The answer will appear here: ${link(task.number)}`);
    }
    case "search_memory": {
      const like = `%${String(args.query ?? "")}%`;
      const answers = await searchAnswers(ws.id, String(args.query ?? ""), 8);
      const rows = await db.select().from(t.memoryEntries).where(and(eq(t.memoryEntries.workspaceId, ws.id), or(ilike(t.memoryEntries.title, like), ilike(t.memoryEntries.bodyMd, like)))).limit(10);
      const a = answers.map((r) => `- Q: ${r.question}\n  A: ${r.answer}\n  (${r.status === "verified" ? "verified" : "being re-checked: confirm before relying on it"}; from ${r.sources.map((x) => x.label).join(", ") || "the team"}${r.dependsOn.length ? `; code: ${r.dependsOn.join(", ")}` : ""})`);
      const n = rows.map((r) => `- ${r.title}: ${r.bodyMd}`);
      return text([a.length ? `Product memory:\n${a.join("\n")}` : "", n.length ? `Team notes:\n${n.join("\n")}` : ""].filter(Boolean).join("\n\n") || "Nothing in memory matches.");
    }
    case "add_memory": {
      await db.insert(t.memoryEntries).values({ workspaceId: ws.id, title: String(args.title).slice(0, 120), bodyMd: String(args.body).slice(0, 4000), createdBy: user.id });
      return text("Saved to team memory.");
    }
  }
  return { ...text(`Unknown tool ${name}`), isError: true };
}
