import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader, ago } from "@/components/ui";
import { summarize } from "@/lib/intelligence";
import { AutoRefresh } from "@/components/auto-refresh";
import * as A from "../../../actions";

const fmt = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);
const short = (m: string) => m.split(":").slice(1).join(":") || m;
const secs = (ms: number | null) => ms == null ? "–" : ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.round(ms / 60_000)}m`;

/** One eval: how the candidate did on each replayed task, next to what the team kept. */
export default async function EvalPage({ params }: { params: Promise<{ ws: string; id: string }> }) {
  const { ws: slug, id } = await params;
  const { ws, role } = await requireMember(slug);
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [ev] = await db.select().from(t.evals).where(and(eq(t.evals.id, id), eq(t.evals.workspaceId, ws.id)));
  if (!ev) notFound();
  const cases = await db.select({ c: t.evalCases, task: { number: t.tasks.number, title: t.tasks.title, lastDiff: t.tasks.lastDiff } })
    .from(t.evalCases).innerJoin(t.tasks, eq(t.tasks.id, t.evalCases.taskId)).where(eq(t.evalCases.evalId, id)).orderBy(asc(t.evalCases.createdAt));
  const s = summarize(cases.map((x) => x.c));
  const open = s.open > 0 && ev.status !== "cancelled";
  const stats = [
    ["Score", s.avgScore != null ? `${s.avgScore}/100` : "–"],
    ["Tests pass", s.testsRate != null ? `${s.testsRate}%` : "no tests"],
    ["Finished", s.finishedRate != null ? `${s.finishedRate}%` : "–"],
    ["Tokens", fmt(s.tokens)],
    ["Avg time", secs(s.avgMs)],
  ];
  return (
    <div>
      <AutoRefresh when={open} />
      <PageHeader title={`Eval: ${short(ev.model)}`} sub={`Judged by ${short(ev.judgeModel)} · ${s.done + s.failed} of ${s.total} replayed${ev.status === "cancelled" ? " · stopped" : ""}`}>
        <Link href={`/w/${slug}/model#evals`} className="btn-ghost h-8">All evals</Link>
        {role === "admin" && (open
          ? <form action={A.cancelEval.bind(null, slug, ev.id)}><button className="btn-ghost h-8">Stop</button></form>
          : <form action={A.deleteEval.bind(null, slug, ev.id)}><button className="btn-ghost h-8 text-danger">Delete</button></form>)}
      </PageHeader>
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {stats.map(([l, v]) => <div key={l} className="card p-3"><div className="text-[11px] text-faint">{l}</div><div className="text-[18px] font-medium mt-0.5">{v}</div></div>)}
        </div>
        {open && <p className="text-[13px] text-muted flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-accent live-dot" />Replaying {s.open} task{s.open === 1 ? "" : "s"}. Replays run after your team&apos;s agent work, one at a time.</p>}
        <div className="space-y-3">
          {cases.map(({ c, task }) => (
            <article key={c.id} className="card p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Link href={`/w/${slug}/t/${task.number}`} className="font-mono text-[12px] text-faint hover:text-accent">{ws.taskPrefix}-{task.number}</Link>
                <span className="flex-1 min-w-0 truncate text-[13px]">{task.title}</span>
                {c.status === "done" ? <span className={`chip h-6 font-medium ${(c.score ?? 0) >= 70 ? "text-accent" : (c.score ?? 0) < 40 ? "text-danger" : ""}`}>{c.score}/100</span>
                  : <span className={`chip h-6 ${c.status === "failed" ? "text-danger" : c.status === "running" ? "text-accent live-dot" : ""}`}>{c.status}</span>}
              </div>
              {c.status === "done" && (
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-muted">
                  <span>{c.testsPassed == null ? "No test command" : c.testsPassed ? "Tests pass" : "Tests fail"}</span>
                  <span>{c.finished ? "Finished" : "Didn't call finish"}</span>
                  <span>{c.turns} turns</span><span>{fmt(c.inputTokens + c.outputTokens)} tokens</span><span>{secs(c.durationMs)}</span>
                </div>
              )}
              {(c.note || c.error) && <p className={`mt-2 text-[13px] leading-relaxed ${c.error ? "text-danger" : ""}`}>{c.error ?? c.note}</p>}
              {c.diff && (
                <details className="mt-3">
                  <summary className="cursor-pointer text-[12px] text-muted">Compare the changes</summary>
                  <div className="mt-2 grid md:grid-cols-2 gap-2">
                    <div><div className="label mb-1">What your team kept</div><pre className="text-[11px] font-mono bg-raised border border-line rounded-lg p-2 overflow-auto max-h-80 whitespace-pre">{(task.lastDiff ?? "").slice(0, 30000)}</pre></div>
                    <div><div className="label mb-1">{short(ev.model)}</div><pre className="text-[11px] font-mono bg-raised border border-line rounded-lg p-2 overflow-auto max-h-80 whitespace-pre">{c.diff.slice(0, 30000)}</pre></div>
                  </div>
                </details>
              )}
            </article>
          ))}
        </div>
        <p className="text-[12px] text-faint" suppressHydrationWarning>Started {ago(ev.createdAt)}{ev.finishedAt ? ` · finished ${ago(ev.finishedAt)}` : ""}</p>
      </div>
    </div>
  );
}

export const dynamic = "force-dynamic";
