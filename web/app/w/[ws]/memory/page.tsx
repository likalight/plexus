import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, atLeast } from "@/lib/authz";
import { userNames } from "@/lib/queries";
import { PageHeader, ago } from "@/components/ui";
import { Markdown } from "@/components/markdown";
import { AutoRefresh } from "@/components/auto-refresh";
import { searchAnswers } from "@/lib/support";
import * as A from "../actions";

const FRESH: Record<string, { label: string; cls: string }> = {
  verified: { label: "Verified", cls: "text-ok border-ok/40" },
  checking: { label: "Re-checking", cls: "text-accent border-accent/40" },
  stale: { label: "Stale: re-checking", cls: "text-warn border-warn/40" },
  outdated: { label: "Out of date", cls: "text-danger border-danger/40" },
};
const KIND: Record<string, string> = { ticket: "Support", task: "Task", pr: "PR", decision: "Decision", code: "Code", ask: "Ask", manual: "Added" };

/**
 * Product memory: what the team has learned about how the product behaves, each answer tied to where it came from
 * and the code it depends on. Support and agents use it first; a change to that code sends it back for a re-check.
 */
export default async function Memory({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ q?: string; f?: string; a?: string; add?: string }> }) {
  const { ws: slug } = await params;
  const sp = await searchParams;
  const { ws, role } = await requireMember(slug);
  const filter = ["verified", "stale"].includes(sp.f ?? "") ? sp.f! : "all";
  const q = (sp.q ?? "").trim();
  const base = q ? await searchAnswers(ws.id, q, 50) : await db.select().from(t.answers).where(eq(t.answers.workspaceId, ws.id)).orderBy(desc(t.answers.updatedAt)).limit(200);
  const rows = base.filter((a) => filter === "all" || (filter === "verified" ? a.status === "verified" : a.status !== "verified"));
  const sel = sp.a ? (await db.select().from(t.answers).where(and(eq(t.answers.id, sp.a), eq(t.answers.workspaceId, ws.id))))[0] : rows[0];
  const notes = await db.select().from(t.memoryEntries).where(eq(t.memoryEntries.workspaceId, ws.id)).orderBy(desc(t.memoryEntries.createdAt));
  const names = await userNames(notes.map((r) => r.createdBy));
  const link = (o: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ q: q || undefined, f: filter === "all" ? undefined : filter, ...o }).filter(([, v]) => v).map(([k, v]) => [k, v!]))}`;
  const checking = rows.some((a) => a.status === "checking" || a.status === "stale");

  return (
    <div>
      <AutoRefresh when={checking} ms={5000} />
      <PageHeader title="Product memory" sub="Everything the team has learned about how the product behaves. Support and agents check here first." >
        <Link href={link({ add: "1" })} className="btn-primary">Add an answer</Link>
      </PageHeader>
      <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-6">
        <form className="flex flex-wrap gap-2" action="">
          <input name="q" defaultValue={q} placeholder="Search: e.g. can invoices export in EUR?" className="input h-9 flex-1 min-w-56" aria-label="Search memory" />
          {filter !== "all" && <input type="hidden" name="f" value={filter} />}
          <button className="btn-ghost h-9">Search</button>
          <div className="flex rounded-lg border border-line p-0.5">
            {[["all", "All"], ["verified", "Verified"], ["stale", "Needs a check"]].map(([id, l]) => (
              <Link key={id} href={link({ f: id === "all" ? undefined : id })} className={`h-7 px-2.5 rounded-md text-[12px] grid place-items-center ${filter === id ? "bg-raised text-text" : "text-muted"}`}>{l}</Link>
            ))}
          </div>
        </form>

        {sp.add && (
          <form action={A.saveAnswerManual.bind(null, slug)} className="card p-4 space-y-3">
            <h2 className="font-medium">Add an answer</h2>
            <label className="block space-y-1"><span className="label">Question</span><input name="question" required className="input" placeholder="Can invoices be exported in EUR?" /></label>
            <label className="block space-y-1"><span className="label">Answer</span><textarea name="answer" required rows={3} className="textarea" placeholder="Yes. Exports use the workspace currency: set it in Settings → Billing." /></label>
            <label className="block space-y-1"><span className="label">Code it depends on (optional, one path per line)</span><textarea name="dependsOn" rows={2} className="textarea font-mono text-[12px]" placeholder="app/invoices/export.ts" /></label>
            <p className="text-[12px] text-faint">When a merged change touches these files, the answer is re-checked before anyone relies on it again.</p>
            <div className="flex gap-2"><button className="btn-primary">Save</button><Link href={link({})} className="btn-ghost">Cancel</Link></div>
          </form>
        )}

        <div className="grid lg:grid-cols-[minmax(0,1fr)_380px] gap-4 items-start">
          <div className="card divide-y divide-line">
            <div className="hidden sm:grid grid-cols-[minmax(0,1fr)_120px_130px] gap-3 px-4 py-2 text-[11px] text-faint"><span>Answer</span><span>Learned from</span><span>Freshness</span></div>
            {rows.map((a) => (
              <Link key={a.id} href={link({ a: a.id })} className={`grid sm:grid-cols-[minmax(0,1fr)_120px_130px] gap-1 sm:gap-3 px-4 py-3 hover:bg-raised/50 ${sel?.id === a.id ? "bg-accent/5" : ""}`}>
                <span className="text-[13px] leading-snug"><span className="text-muted">{a.question}</span><br />{a.answer}</span>
                <span className="text-[12px] text-muted">{[...new Set(a.sources.map((s) => KIND[s.kind] ?? s.kind))].join(" · ") || "–"}</span>
                <span><span className={`chip h-5 border ${FRESH[a.status]?.cls ?? ""}`}>{FRESH[a.status]?.label ?? a.status}</span>{a.verifiedAt && a.status === "verified" && <span className="block text-[11px] text-faint mt-0.5" suppressHydrationWarning>{ago(a.verifiedAt)}</span>}</span>
              </Link>
            ))}
            {!rows.length && <div className="p-6 text-center text-[13px] text-muted">{q ? "Nothing in memory matches that yet." : "No answers yet. They're added when support replies, Ask answers are saved, and fixes merge."}</div>}
          </div>

          {sel && (
            <aside className="card p-4 space-y-3 lg:sticky lg:top-4">
              <div className="label">Selected answer</div>
              <p className="text-[13px] text-muted">{sel.question}</p>
              <p className="text-[15px] font-medium leading-relaxed">{sel.answer}</p>
              <span className={`chip h-6 border ${FRESH[sel.status]?.cls ?? ""}`}>{FRESH[sel.status]?.label ?? sel.status}</span>
              {sel.note && <p className="text-[12px] text-muted">{sel.note}</p>}
              <div className="divide-y divide-line border border-line rounded-lg">
                {sel.sources.map((s, i) => (
                  <div key={i} className="flex gap-3 px-3 py-2 text-[12px]"><span className="w-16 text-accent">{KIND[s.kind] ?? s.kind}</span>
                    <span className="flex-1">{s.href ? <a href={s.href} className="underline">{s.label}</a> : s.label}</span></div>
                ))}
                {sel.dependsOn.length > 0 && (
                  <details className="px-3 py-2 text-[12px]"><summary className="cursor-pointer"><span className="text-accent">Depends on</span> {sel.dependsOn.length} file{sel.dependsOn.length === 1 ? "" : "s"}</summary>
                    <p className="mt-1 font-mono text-muted break-all">{sel.dependsOn.join(" · ")}</p></details>
                )}
              </div>
              <p className="text-[12px] text-faint">Used {sel.uses} time{sel.uses === 1 ? "" : "s"} in support replies.</p>
              <div className="flex flex-wrap gap-2">
                <form action={A.recheckAnswerNow.bind(null, slug, sel.id)}><button className="btn-ghost h-8">Re-check against the code</button></form>
                {atLeast(role, "approver") && <form action={A.deleteAnswer.bind(null, slug, sel.id)}><button className="btn-ghost h-8 text-danger">Remove</button></form>}
              </div>
            </aside>
          )}
        </div>

        <section className="space-y-3">
          <div>
            <h2 className="font-medium">Team notes for agents</h2>
            <p className="text-[12px] text-muted">Decisions and conventions every agent should know without being told again.</p>
          </div>
          <form action={A.addMemory.bind(null, slug)} className="card p-4 space-y-2">
            <input name="title" required placeholder="e.g. Auth and database" className="input" aria-label="Note title" />
            <textarea name="body" required rows={3} placeholder="e.g. We use Clerk for auth and Postgres with JSON fields; don't add another ORM." className="textarea" aria-label="Note" />
            <button className="btn-primary h-8">Remember this</button>
          </form>
          {notes.map((m) => (
            <article key={m.id} className="card p-4">
              <div className="flex items-center gap-2">
                <h3 className="font-medium flex-1">{m.title}</h3>
                <span className="text-[12px] text-faint" suppressHydrationWarning>{m.createdBy ? names.get(m.createdBy) : ""} · {ago(m.createdAt)}</span>
                {atLeast(role, "approver") && <form action={A.deleteMemory.bind(null, slug, m.id)}><button className="btn-ghost h-7 text-danger">Forget</button></form>}
              </div>
              <Markdown text={m.bodyMd} className="text-muted mt-1" />
            </article>
          ))}
        </section>
      </div>
    </div>
  );
}
