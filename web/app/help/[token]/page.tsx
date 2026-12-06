import { notFound, redirect } from "next/navigation";
import { publicTicket, workspaceBySupportToken } from "@/lib/support";
import { kick } from "@/lib/runner";

/** The public help form: customers ask a question or report a problem. Embeddable in an iframe. */
export default async function Help({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ error?: string }> }) {
  const { token } = await params;
  const { error } = await searchParams;
  const ws = await workspaceBySupportToken(token);
  if (!ws) notFound();
  async function submit(fd: FormData) {
    "use server";
    if (String(fd.get("website") ?? "")) redirect(`/help/${token}`); // bots fill the hidden field
    const w = await workspaceBySupportToken(token);
    if (!w) notFound();
    let key: string;
    try {
      const tk = await publicTicket(w, { subject: String(fd.get("subject") ?? ""), body: String(fd.get("body") ?? ""), name: String(fd.get("name") ?? "").trim(),
        email: String(fd.get("email") ?? "").trim(), org: String(fd.get("org") ?? "").trim(), channel: "widget" });
      key = tk.publicKey;
    } catch (e) {
      redirect(`/help/${token}?error=${encodeURIComponent((e as Error).message)}`);
    }
    kick();
    redirect(`/help/${token}/t/${key}`);
  }
  return (
    <main className="min-h-dvh bg-bg px-4 py-8 sm:py-14">
      <div className="max-w-lg mx-auto">
        <div className="text-[12px] text-faint">{ws.name} support</div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">How can we help?</h1>
        <p className="mt-2 text-muted text-[14px] leading-relaxed">Ask a question or tell us what isn&apos;t working. You&apos;ll get a private link to follow the conversation.</p>
        {error && <p role="alert" className="mt-4 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[13px] text-danger">{error}</p>}
        <form action={submit} className="mt-6 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block space-y-1"><span className="label">Your name</span><input name="name" className="input" autoComplete="name" /></label>
            <label className="block space-y-1"><span className="label">Email (for replies)</span><input name="email" type="email" className="input" autoComplete="email" /></label>
          </div>
          <label className="block space-y-1"><span className="label">Company (optional)</span><input name="org" className="input" autoComplete="organization" /></label>
          <label className="block space-y-1"><span className="label">Subject</span><input name="subject" className="input" maxLength={140} /></label>
          <label className="block space-y-1"><span className="label">What do you need?</span><textarea name="body" required minLength={5} rows={6} className="textarea" placeholder="What happened, what you expected, and the steps to see it." /></label>
          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden className="hidden" />
          <button className="btn-primary h-10 w-full sm:w-auto">Send</button>
        </form>
      </div>
    </main>
  );
}
