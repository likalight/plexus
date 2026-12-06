import Link from "next/link";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader, ago } from "@/components/ui";
import { AutoRefresh } from "@/components/auto-refresh";
import { STATUSES, STATUS_LABEL, supKey, supportStats, ticketThread } from "@/lib/support";
import * as A from "../actions";

const TONE: Record<string, string> = {
  new: "text-accent border-accent/40", investigating: "text-warn border-warn/40", escalated: "text-violet-400 border-violet-400/40",
  waiting: "text-muted border-line", solved: "text-faint border-line",
};
const VERDICT: Record<string, string> = { answered: "Answered from the code", bug: "Bug reproduced", feature: "Not supported yet", needs_info: "Needs more from the customer" };
const CHANNEL: Record<string, string> = { web: "Logged by the team", widget: "Help page", email: "Email", slack: "Slack", api: "API" };
const dur = (s: number | null) => s == null ? "–" : s < 3600 ? `${Math.max(1, Math.round(s / 60))}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`;

/** The support queue: tickets from every channel, triaged against product memory, investigated by a read-only agent. */
export default async function Support({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ s?: string; t?: string; new?: string }> }) {
  const { ws: slug } = await params;
  const sp = await searchParams;
  const { ws } = await requireMember(slug);
  const filter = STATUSES.includes(sp.s as never) ? sp.s! : "open";
  const all = await db.select().from(t.tickets).where(eq(t.tickets.workspaceId, ws.id)).orderBy(desc(t.tickets.updatedAt)).limit(300);
  const list = all.filter((x) => filter === "open" ? x.status !== "solved" : x.status === filter);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, all.filter((x) => x.status === s).length]));
  const sel = all.find((x) => x.number === Number(sp.t)) ?? (sp.new ? null : list[0]) ?? null;
  const stats = await supportStats(ws.id);
  const q = (o: Record<string, string | number | undefined>) => `?${new URLSearchParams(Object.entries({ s: filter === "open" ? undefined : filter, t: sel?.number, ...o }).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]))}`;
  const busy = all.some((x) => x.triageStatus === "queued" || x.triageStatus === "running" || x.status === "investigating");

  return (
    <div className="flex flex-col h-dvh">
      <AutoRefresh when={busy} ms={3000} />
      <PageHeader title="Support" sub={`${stats.open} open · answered without an engineer ${stats.withoutEngineer ?? "–"}${stats.withoutEngineer != null ? "%" : ""} · median first reply ${dur(stats.medianFirstS)} · ${stats.becameTasks} became fixes (30 days)`}>
        <Link href={`?new=1`} className="btn-primary">New ticket</Link>
      </PageHeader>
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <aside className="md:w-[380px] shrink-0 border-b md:border-b-0 md:border-r border-line flex flex-col min-h-0 max-h-[45dvh] md:max-h-none">
          <nav className="flex gap-1 px-3 py-2 border-b border-line overflow-x-auto text-[12px]" aria-label="Ticket status">
            {[["open", "Open"], ...STATUSES.map((s) => [s, STATUS_LABEL[s]])].map(([id, l]) => (
              <Link key={id} href={`?${id === "open" ? "" : `s=${id}`}`} className={`h-7 px-2.5 rounded-md whitespace-nowrap flex items-center gap-1 ${filter === id ? "bg-raised text-text" : "text-muted hover:text-text"}`}>
                {l}{id !== "open" && counts[id] ? <span className="text-faint">{counts[id]}</span> : null}
              </Link>
            ))}
          </nav>
          <ul className="flex-1 overflow-y-auto divide-y divide-line">
            {list.map((x) => (
              <li key={x.id}>
                <Link href={q({ t: x.number })} className={`block px-4 py-3 hover:bg-raised/50 ${sel?.id === x.id ? "bg-accent/5 border-l-2 border-accent" : "border-l-2 border-transparent"}`}>
                  <div className="flex justify-between gap-2 text-[11px] text-faint">
                    <span className="truncate">{supKey(x.number)} · {CHANNEL[x.channel] ?? x.channel} · {x.customerName ?? x.customerEmail ?? "Customer"}{x.customerOrg ? `, ${x.customerOrg}` : ""}</span>
                    <span suppressHydrationWarning className="shrink-0">{ago(x.updatedAt)}</span>
                  </div>
                  <div className="mt-1 text-[13px] line-clamp-2">{x.subject}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px]">
                    <span className={`chip h-5 border ${TONE[x.status]}`}>{STATUS_LABEL[x.status]}</span>
                    {x.triageStatus === "queued" || x.triageStatus === "running" ? <span className="chip h-5 text-accent live-dot">Triaging</span> : null}
                    {x.triage?.answerId && <span className="chip h-5 text-accent">Memory match</span>}
                    {x.category && <span className="chip h-5 capitalize">{x.category}</span>}
                    {x.draftReply && x.status === "new" && <span className="chip h-5">Reply drafted</span>}
                  </div>
                </Link>
              </li>
            ))}
            {!list.length && <li className="p-6 text-center text-[13px] text-muted">No tickets here.</li>}
          </ul>
        </aside>
        <section className="flex-1 min-w-0 overflow-y-auto">
          {sp.new ? <NewTicket slug={slug} /> : sel ? <TicketDetail slug={slug} id={sel.id} prefix={ws.taskPrefix} /> : (
            <div className="p-10 text-center text-muted text-[14px] max-w-md mx-auto">
              <p className="text-text font-medium">No tickets yet</p>
              <p className="mt-2">Share your help page with customers, forward your support email, or pick a Slack channel in Settings → Support. Or log one yourself.</p>
              <Link href="?new=1" className="btn-primary mt-4 inline-flex">Log a ticket</Link>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function NewTicket({ slug }: { slug: string }) {
  return (
    <form action={A.createTicket.bind(null, slug)} className="p-5 md:p-7 max-w-2xl space-y-3">
      <h2 className="font-medium">Log a ticket</h2>
      <p className="text-[13px] text-muted">For a question that came in by phone, chat or a meeting. Triage checks memory and drafts a reply.</p>
      <div className="grid sm:grid-cols-3 gap-3">
        <label className="block space-y-1"><span className="label">Customer</span><input name="name" className="input" /></label>
        <label className="block space-y-1"><span className="label">Email</span><input name="email" type="email" className="input" /></label>
        <label className="block space-y-1"><span className="label">Company</span><input name="org" className="input" /></label>
      </div>
      <label className="block space-y-1"><span className="label">Subject</span><input name="subject" className="input" /></label>
      <label className="block space-y-1"><span className="label">What they said</span><textarea name="body" required rows={6} className="textarea" /></label>
      <div className="flex gap-2"><button className="btn-primary">Create ticket</button><Link href="?" className="btn-ghost">Cancel</Link></div>
    </form>
  );
}

async function TicketDetail({ slug, id, prefix }: { slug: string; id: string; prefix: string }) {
  const [tk] = await db.select().from(t.tickets).where(eq(t.tickets.id, id));
  const thread = await ticketThread(tk.id);
  const [answer] = tk.triage?.answerId ? await db.select().from(t.answers).where(eq(t.answers.id, tk.triage.answerId)) : [];
  const [task] = tk.taskId ? await db.select().from(t.tasks).where(eq(t.tasks.id, tk.taskId)) : [];
  const steps = tk.investigationTaskId ? await db.select().from(t.runSteps).where(eq(t.runSteps.taskId, tk.investigationTaskId)).orderBy(asc(t.runSteps.createdAt)) : [];
  const [invRun] = tk.investigationTaskId ? await db.select().from(t.agentRuns).where(eq(t.agentRuns.taskId, tk.investigationTaskId)).orderBy(desc(t.agentRuns.createdAt)).limit(1) : [];
  const related = await db.select({ id: t.tickets.id, number: t.tickets.number, subject: t.tickets.subject, customerName: t.tickets.customerName })
    .from(t.tickets).where(and(eq(t.tickets.workspaceId, tk.workspaceId), inArray(t.tickets.id, [tk.duplicateOfId ?? "00000000-0000-0000-0000-000000000000"])));
  const dupes = await db.select({ number: t.tickets.number, customerName: t.tickets.customerName }).from(t.tickets).where(eq(t.tickets.duplicateOfId, tk.id));
  const inv = tk.investigation;
  const invMs = invRun?.finishedAt && invRun.startedAt ? invRun.finishedAt.getTime() - invRun.startedAt.getTime() : null;
  const deliverHint = tk.channel === "email" ? `Sends by email to ${tk.customerEmail}.` : tk.channel === "slack" ? "Posts in the Slack thread." : tk.channel === "widget" || tk.channel === "api" ? "Shows on the customer's private help link." : "Saved on the ticket; send it the way you talk to them.";

  return (
    <div className="p-5 md:p-7 space-y-5 max-w-4xl">
      <header className="space-y-1">
        <div className="text-[12px] text-faint">{supKey(tk.number)} · {CHANNEL[tk.channel] ?? tk.channel} · {tk.customerName ?? "Customer"}{tk.customerEmail ? ` <${tk.customerEmail}>` : ""}{tk.customerOrg ? ` · ${tk.customerOrg}` : ""}</div>
        <h2 className="text-xl font-semibold tracking-tight">{tk.subject}</h2>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className={`chip h-6 border ${TONE[tk.status]}`}>{STATUS_LABEL[tk.status]}</span>
          {tk.category && <span className="chip h-6 capitalize">{tk.category}</span>}
          {tk.severity && <span className={`chip h-6 capitalize ${tk.severity === "high" || tk.severity === "critical" ? "text-danger" : ""}`}>{tk.severity}</span>}
          <span className="flex-1" />
          {tk.status !== "investigating" && !tk.taskId && <form action={A.investigateTicket.bind(null, slug, tk.id)}><button className="btn-ghost h-8">{tk.investigationTaskId ? "Investigate again" : "Investigate"}</button></form>}
          {!tk.taskId && <form action={A.escalateTicket.bind(null, slug, tk.id)}><button className={tk.investigation?.verdict === "bug" ? "btn-primary h-8" : "btn-ghost h-8"}>Escalate to engineering</button></form>}
          {tk.status === "solved"
            ? <form action={A.setTicketStatus.bind(null, slug, tk.id, "new")}><button className="btn-ghost h-8">Reopen</button></form>
            : <form action={A.setTicketStatus.bind(null, slug, tk.id, "solved")}><button className="btn-ghost h-8">Mark solved</button></form>}
        </div>
      </header>

      {answer && (
        <section className="rounded-xl border border-accent/30 bg-accent/5 p-4 space-y-2">
          <div className="text-[11px] font-semibold tracking-wider text-accent">FROM PRODUCT MEMORY</div>
          <p className="text-[15px] font-medium leading-relaxed">“{answer.answer}”</p>
          <p className="text-[12px] text-muted">
            {answer.status === "verified" ? <>Verified <span suppressHydrationWarning>{answer.verifiedAt ? ago(answer.verifiedAt) : ""}</span></> : answer.status === "outdated" ? "Marked out of date: check before using it" : "Being re-checked against today's code"}
            {answer.sources.length ? ` · from ${answer.sources.map((s) => s.label).join(", ")}` : ""} · used {answer.uses} time{answer.uses === 1 ? "" : "s"}
          </p>
          <p className="text-[12px] text-muted">The reply below is drafted from it. <Link href={`/w/${slug}/memory?a=${answer.id}`} className="underline">Open in memory</Link></p>
        </section>
      )}

      {tk.investigationTaskId && (
        <section className="card p-4 space-y-3">
          <div className="flex items-center justify-between text-[12px]">
            <span className="font-medium text-[13px]">Investigation agent · read-only</span>
            <span className={tk.status === "investigating" ? "text-accent live-dot" : "text-faint"}>{tk.status === "investigating" ? "working…" : inv ? `done${invMs ? ` · ${Math.max(1, Math.round(invMs / 1000))}s` : ""}` : invRun?.status === "failed" ? "failed" : ""}</span>
          </div>
          {steps.length > 0 && (
            <ol className="font-mono text-[12px] text-muted leading-relaxed max-h-48 overflow-y-auto">
              {steps.map((s) => <li key={s.id} className={s.ok ? "" : "text-danger"}>{s.kind === "read" ? "◇" : s.kind === "run" ? "›" : "·"} {s.summary}</li>)}
            </ol>
          )}
          {invRun?.status === "failed" && <p className="text-[13px] text-danger">{invRun.error}</p>}
          {inv && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-[12px]">
                <span className={`chip h-6 ${inv.verdict === "bug" ? "text-danger" : "text-accent"}`}>{VERDICT[inv.verdict]}</span>
                {inv.severity && <span className="chip h-6 capitalize">{inv.severity}</span>}
              </div>
              {inv.steps.length > 0 && (
                <div><div className="label mb-1">Steps to reproduce</div>
                  <ol className="list-decimal pl-5 text-[13px] leading-relaxed">{inv.steps.map((s, i) => <li key={i}>{s}</li>)}</ol></div>
              )}
              <details className="text-[13px]">
                <summary className="cursor-pointer text-muted">For engineering</summary>
                <p className="mt-2 whitespace-pre-wrap leading-relaxed">{inv.engineering}</p>
                {inv.files.length > 0 && <p className="mt-2 font-mono text-[12px] text-muted">{inv.files.join(" · ")}</p>}
              </details>
            </div>
          )}
        </section>
      )}

      {(task || related.length > 0 || dupes.length > 0) && (
        <section className="card p-4 space-y-1.5 text-[13px]">
          <div className="label mb-1">Linked</div>
          {task && <div>Engineering: <Link href={`/w/${slug}/t/${task.number}`} className="underline">{prefix}-{task.number} {task.title}</Link> · <span className="text-muted">{task.prState === "merged" ? "fix merged" : task.status.replace("_", " ")}</span></div>}
          {related.map((r) => <div key={r.id}>Same problem as <Link href={`?t=${r.number}`} className="underline">{supKey(r.number)}</Link> · {r.subject}</div>)}
          {dupes.length > 0 && <div>Duplicates: {dupes.map((d) => `${supKey(d.number)}${d.customerName ? ` (${d.customerName})` : ""}`).join(", ")}</div>}
        </section>
      )}

      <ol className="space-y-2.5">
        {thread.map((m) => (
          <li key={m.id} className={m.internal ? "text-[12px] text-faint pl-3 border-l border-line" : `rounded-xl border px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap ${m.author === "team" ? "border-accent/30 bg-accent/5 ml-6 sm:ml-12" : "border-line bg-panel mr-6 sm:mr-12"}`}>
            {!m.internal && <div className="text-[11px] text-faint mb-1">{m.author === "team" ? `Team${m.delivered && m.delivered !== "none" ? ` · sent via ${m.delivered}` : ""}` : tk.customerName ?? "Customer"} · <span suppressHydrationWarning>{ago(m.createdAt)}</span></div>}
            {m.internal && m.author === "team" ? <span>Note: {m.body}</span> : m.body}
          </li>
        ))}
      </ol>

      <form action={A.replyTicket.bind(null, slug, tk.id)} className="card p-4 space-y-3">
        <label className="block space-y-1">
          <span className="label">{tk.draftReply ? "Draft reply · edit before sending" : "Reply"}</span>
          <textarea key={tk.draftReply ?? "empty"} name="body" rows={6} defaultValue={tk.draftReply ?? ""} className="textarea" />
        </label>
        {inv?.answer && !tk.triage?.answerId && (
          <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="saveToMemory" defaultChecked className="mt-0.5" />
            <span>Save to product memory: <span className="text-muted">“{inv.answer.answer}”</span></span></label>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary">Send reply</button>
          <button name="solve" value="1" className="btn-ghost">Send and solve</button>
          <button name="note" value="1" className="btn-ghost">Add as internal note</button>
          <span className="text-[12px] text-faint">{deliverHint}</span>
        </div>
      </form>
    </div>
  );
}
