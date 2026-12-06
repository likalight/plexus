import Link from "next/link";
import { and, desc, eq, gte } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader, Empty, ago } from "@/components/ui";

const KIND: Record<string, string> = { plan: "Planning", build: "Building", review: "Review", qa: "QA", setup: "Setup", verify: "Verify", ask: "Ask", snapshot: "Snapshot" };
const fmt = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);

/** Tokens used by each member's tasks, and the latest agent runs. Runs on someone's own plan count too. */
export default async function Usage({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ days?: string; who?: string }> }) {
  const { ws: slug } = await params;
  const sp = await searchParams;
  const days = [7, 30, 90].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const { ws } = await requireMember(slug);
  const since = new Date(Date.now() - days * 864e5);
  const rows = await db.select({ run: t.agentRuns, task: { number: t.tasks.number, title: t.tasks.title, createdBy: t.tasks.createdBy } })
    .from(t.agentRuns).innerJoin(t.tasks, eq(t.agentRuns.taskId, t.tasks.id))
    .where(and(eq(t.tasks.workspaceId, ws.id), gte(t.agentRuns.createdAt, since))).orderBy(desc(t.agentRuns.createdAt));
  const members = await db.select({ id: t.users.id, name: t.users.name, email: t.users.email, role: t.members.role })
    .from(t.members).innerJoin(t.users, eq(t.members.userId, t.users.id)).where(eq(t.members.workspaceId, ws.id));
  const name = (id: string | null) => members.find((m) => m.id === id)?.name ?? members.find((m) => m.id === id)?.email ?? "Automations and integrations";
  const by = new Map<string, { tokens: number; runs: number }>();
  for (const { run, task } of rows) {
    const k = task.createdBy ?? "none";
    const cur = by.get(k) ?? { tokens: 0, runs: 0 };
    cur.tokens += run.inputTokens + run.outputTokens; cur.runs += 1; by.set(k, cur);
  }
  const total = [...by.values()].reduce((a, b) => a + b.tokens, 0);
  const per = [...by.entries()].sort((a, b) => b[1].tokens - a[1].tokens);
  const recent = rows.filter(({ task }) => !sp.who || (task.createdBy ?? "none") === sp.who).slice(0, 40);
  const q = (o: Record<string, string | number | undefined>) => `?${new URLSearchParams(Object.entries({ days, who: sp.who, ...o }).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => [k, String(v)]))}`;
  return (
    <div>
      <PageHeader title="Usage" sub={`${fmt(total)} tokens across ${rows.length} agent run${rows.length === 1 ? "" : "s"} in the last ${days} days`}>
        <div className="flex rounded-lg border border-line p-0.5">
          {[7, 30, 90].map((d) => <Link key={d} href={q({ days: d })} className={`h-7 px-2.5 rounded-md text-[12px] grid place-items-center ${d === days ? "bg-raised text-text" : "text-muted"}`}>{d} days</Link>)}
        </div>
      </PageHeader>
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
        <section className="card p-4">
          <h2 className="label mb-3">By member</h2>
          {per.length ? (
            <div className="space-y-2.5">
              {per.map(([id, v]) => (
                <Link key={id} href={q({ who: sp.who === id ? "" : id })} className={`block rounded-md px-2 py-1.5 ${sp.who === id ? "bg-raised" : "hover:bg-raised/60"}`}>
                  <div className="flex items-center gap-3 text-[13px]">
                    <span className="flex-1 truncate">{name(id === "none" ? null : id)}</span>
                    <span className="text-faint text-[12px]">{v.runs} run{v.runs === 1 ? "" : "s"}</span>
                    <span className="font-mono w-16 text-right">{fmt(v.tokens)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-raised overflow-hidden"><div className="h-full bg-accent" style={{ width: `${total ? Math.max(2, (v.tokens / total) * 100) : 0}%` }} /></div>
                </Link>
              ))}
            </div>
          ) : <p className="text-[13px] text-muted">No agent runs in this period.</p>}
          <p className="mt-3 text-[12px] text-faint">Tokens reported by the model provider. Runs on someone&apos;s own Claude or ChatGPT plan are counted here but billed to that plan.</p>
        </section>
        <section>
          <h2 className="label mb-2">Recent activity{sp.who ? ` · ${name(sp.who === "none" ? null : sp.who)}` : ""}</h2>
          {recent.length ? (
            <div className="card divide-y divide-line">
              {recent.map(({ run, task }) => (
                <Link key={run.id} href={`/w/${slug}/t/${task.number}`} className="flex items-center gap-3 px-3 h-11 text-[13px] hover:bg-raised/50">
                  <span className="w-20 text-muted">{KIND[run.kind] ?? run.kind}</span>
                  <span className="font-mono text-[12px] text-faint w-16 shrink-0">{ws.taskPrefix}-{task.number}</span>
                  <span className="flex-1 truncate">{task.title}</span>
                  <span className="hidden md:block text-[12px] text-faint truncate max-w-40">{run.model}</span>
                  <span className="font-mono text-[12px] w-14 text-right">{fmt(run.inputTokens + run.outputTokens)}</span>
                  <span className="text-[12px] text-faint w-16 text-right" suppressHydrationWarning>{ago(run.createdAt)}</span>
                </Link>
              ))}
            </div>
          ) : <Empty title="Nothing yet" body="Agent runs show up here as they happen." />}
        </section>
      </div>
    </div>
  );
}
