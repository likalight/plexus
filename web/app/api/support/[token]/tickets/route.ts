import { publicTicket, workspaceBySupportToken } from "@/lib/support";
import { kick } from "@/lib/runner";

const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
export const OPTIONS = () => new Response(null, { status: 204, headers: cors });

/** Create a ticket from your own form or app. Body: { subject?, body, name?, email?, org? }. Returns the customer's private link. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ws = await workspaceBySupportToken(token);
  if (!ws) return Response.json({ error: "Not found" }, { status: 404, headers: cors });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const tk = await publicTicket(ws, { subject: String(b.subject ?? ""), body: String(b.body ?? b.message ?? ""), name: String(b.name ?? ""), email: String(b.email ?? ""), org: String(b.org ?? b.company ?? ""), channel: "api" });
    kick();
    return Response.json({ ticket: `SUP-${tk.number}`, url: `${process.env.APP_URL ?? new URL(req.url).origin}/help/${token}/t/${tk.publicKey}` }, { headers: cors });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400, headers: cors });
  }
}
