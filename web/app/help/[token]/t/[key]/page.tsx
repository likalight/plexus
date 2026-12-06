import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { addCustomerMessage, supKey, ticketThread, workspaceBySupportToken } from "@/lib/support";
import { kick } from "@/lib/runner";

/** The customer's private view of their conversation, from the link they got after asking. */
export default async function HelpThread({ params }: { params: Promise<{ token: string; key: string }> }) {
  const { token, key } = await params;
  const ws = await workspaceBySupportToken(token);
  if (!ws || !/^[a-f0-9]{32}$/.test(key)) notFound();
  const [tk] = await db.select().from(t.tickets).where(and(eq(t.tickets.workspaceId, ws.id), eq(t.tickets.publicKey, key)));
  if (!tk) notFound();
  const thread = (await ticketThread(tk.id, false)).filter((m) => m.author === "customer" || m.author === "team");
  async function reply(fd: FormData) {
    "use server";
    const body = String(fd.get("body") ?? "").trim();
    const w = await workspaceBySupportToken(token);
    const [cur] = w ? await db.select().from(t.tickets).where(and(eq(t.tickets.workspaceId, w.id), eq(t.tickets.publicKey, key))) : [];
    if (!cur) notFound();
    if (body.length >= 2) await addCustomerMessage(cur, body);
    kick();
    redirect(`/help/${token}/t/${key}`);
  }
  return (
    <main className="min-h-dvh bg-bg px-4 py-8 sm:py-14">
      <div className="max-w-lg mx-auto">
        <div className="text-[12px] text-faint">{ws.name} support · {supKey(tk.number)}</div>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">{tk.subject}</h1>
        <p className="mt-1 text-[13px] text-muted">{tk.status === "solved" ? "Solved. Reply below if you still need help." : "We've got it. Replies appear here" + (tk.customerEmail ? " and in your email." : ". Keep this link to come back.")}</p>
        <ol className="mt-6 space-y-3">
          {thread.map((m) => (
            <li key={m.id} className={`rounded-xl border px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap ${m.author === "team" ? "border-accent/30 bg-accent/5" : "border-line bg-panel"}`}>
              <div className="text-[11px] text-faint mb-1">{m.author === "team" ? `${ws.name}` : "You"} · <time suppressHydrationWarning>{m.createdAt.toLocaleString()}</time></div>
              {m.body}
            </li>
          ))}
        </ol>
        <form action={reply} className="mt-6 space-y-2">
          <label className="block space-y-1"><span className="label">Reply</span><textarea name="body" required rows={4} className="textarea" /></label>
          <button className="btn-primary h-9">Send</button>
        </form>
      </div>
    </main>
  );
}
