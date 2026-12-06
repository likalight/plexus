import { requireMember, route } from "@/lib/authz";
import { inboxItems } from "@/lib/inbox";

export const dynamic = "force-dynamic";

/** Polled by the notifier in the sidebar. */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { ws, role, discipline } = await requireMember(slug);
  const items = await inboxItems(ws.id, role, discipline);
  return Response.json({ prefix: ws.taskPrefix, items: items.map(({ key, number, title, why }) => ({ key, number, title, why })) });
});
