import { and, asc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, route } from "@/lib/authz";
import { toOpenAIMessages, toOpenAITools, type Msg, type Tool } from "@/lib/llm";
import { builtTasks, outcome } from "@/lib/intelligence";
import { audit } from "@/lib/audit";

export const maxDuration = 60;

/**
 * Recorded agent conversations as JSONL for fine-tuning, one run per line, in the OpenAI chat format
 * (messages + tools) that OpenAI, Together, Fireworks, Axolotl and most open-source trainers accept.
 * ?set=good (default) keeps runs whose work the team kept; ?set=all includes everything. ?kind=build filters.
 */
export const GET = route(async (req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { ws, user } = await requireMember(slug, "admin");
  const q = new URL(req.url).searchParams;
  const set = q.get("set") === "all" ? "all" : "good";
  const kind = q.get("kind");
  const built = await builtTasks(ws.id);
  const enc = new TextEncoder();
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name ?? user.email ?? "someone", action: "traces.exported", meta: { set, kind } });

  // Page through so large workspaces don't load every trace at once.
  const stream = new ReadableStream({
    async start(ctrl) {
      for (let offset = 0; ; offset += 100) {
        const rows = await db.select({ tr: t.traces, status: t.tasks.status, prState: t.tasks.prState })
          .from(t.traces).innerJoin(t.tasks, eq(t.tasks.id, t.traces.taskId))
          .where(and(eq(t.traces.workspaceId, ws.id), ...(kind ? [eq(t.traces.kind, kind)] : [])))
          .orderBy(asc(t.traces.createdAt), asc(t.traces.id)).limit(100).offset(offset);
        if (!rows.length) break;
        for (const r of rows) {
          if (set === "good" && outcome(r, built.has(r.tr.taskId), r.tr.kind) !== "good") continue;
          const line = { messages: toOpenAIMessages(r.tr.system, r.tr.messages as Msg[]), tools: toOpenAITools(r.tr.tools as Tool[]) };
          ctrl.enqueue(enc.encode(JSON.stringify(line) + "\n"));
        }
        if (rows.length < 100) break;
      }
      ctrl.close();
    },
  });
  return new Response(stream, { headers: {
    "content-type": "application/jsonl; charset=utf-8",
    "content-disposition": `attachment; filename="${ws.slug}-traces-${set}${kind ? `-${kind}` : ""}.jsonl"`,
  } });
});
