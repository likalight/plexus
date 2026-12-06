import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { addCustomerMessage, publicTicket, workspaceBySupportToken } from "@/lib/support";
import { kick } from "@/lib/runner";

/**
 * Inbound email. Point your email provider's inbound webhook here (Postmark, Resend, Mailgun, SendGrid, or anything that
 * posts JSON or a form). A reply whose subject carries [SUP-n] from the same sender joins that ticket; anything else opens one.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ws = await workspaceBySupportToken(token);
  if (!ws) return new Response("not found", { status: 404 });
  const type = req.headers.get("content-type") ?? "";
  const b: Record<string, unknown> = type.includes("json") ? await req.json().catch(() => ({}))
    : Object.fromEntries((await req.formData().catch(() => new FormData())).entries());
  const pick = (...k: string[]) => { for (const x of k) { const v = b[x]; if (typeof v === "string" && v.trim()) return v.trim(); } return ""; };
  const fromRaw = pick("From", "from", "sender");
  const fromObj = b.from && typeof b.from === "object" ? b.from as { email?: string; name?: string } : null;
  const email = (fromObj?.email ?? fromRaw.match(/<([^>]+)>/)?.[1] ?? fromRaw).toLowerCase().trim();
  const name = fromObj?.name ?? (pick("FromName") || fromRaw.replace(/<[^>]+>/, "").replace(/"/g, "").trim());
  const subject = pick("Subject", "subject");
  // Drop quoted history so the ticket shows what they just wrote.
  const text = pick("StrippedTextReply", "stripped-text", "TextBody", "text", "body-plain", "plain")
    .split(/\n(?:On .+wrote:|-{2,} ?Original Message|>)/)[0].trim() || pick("HtmlBody", "html").replace(/<[^>]+>/g, " ").trim();
  const messageId = pick("MessageID", "message-id", "Message-Id") || null;
  if (!email || !text) return Response.json({ ok: true, skipped: "no sender or text" });
  const n = Number(subject.match(/\[SUP-(\d+)\]/)?.[1]);
  if (n) {
    const [tk] = await db.select().from(t.tickets).where(and(eq(t.tickets.workspaceId, ws.id), eq(t.tickets.number, n)));
    if (tk && tk.customerEmail === email) { await addCustomerMessage(tk, text); return Response.json({ ok: true, ticket: `SUP-${n}` }); }
  }
  try {
    const tk = await publicTicket(ws, { subject: subject.replace(/^(re|fwd?):\s*/i, ""), body: text, name, email, channel: "email", sourceRef: messageId });
    kick();
    return Response.json({ ok: true, ticket: `SUP-${tk.number}` });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message });
  }
}
