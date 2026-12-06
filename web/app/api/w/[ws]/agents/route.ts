import { requireMember, route } from "@/lib/authz";
import { agentsBoard } from "@/lib/agents-board";
import { kick } from "@/lib/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Polled by the live agents board. */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug);
  kick();
  return Response.json(await agentsBoard(ws.id, ws.taskPrefix));
});
