import Link from "next/link";
import { eq, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader } from "@/components/ui";

/** Delivery health from the workspace's own history, with one-click tasks for what looks wrong. */
export default async function Health({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug);
  const tasks = (await db.select().from(t.tasks).where(eq(t.tasks.workspaceId, ws.id))).filter((x) => x.kind === "change");
  const ids = tasks.map((x) => x.id);
  const runs = ids.length ? await db.select().from(t.agentRuns).where(inArray(t.agentRuns.taskId, ids)) : [];
  const [repo] = await db.select().from(t.repos).where(eq(t.repos.workspaceId, ws.id)).limit(1);

  const finished = runs.filter((r) => r.status === "done" || r.status === "failed");
  const failRate = finished.length ? finished.filter((r) => r.status === "failed").length / finished.length : 0;
  const scored = tasks.filter((x) => x.readinessScore != null);
  const avgReady = scored.length ? Math.round(scored.reduce((a, x) => a + (x.readinessScore ?? 0), 0) / scored.length) : null;
  const merged = tasks.filter((x) => x.prState === "merged");
  const cycle = merged.length ? merged.reduce((a, x) => a + (+x.updatedAt - +x.createdAt), 0) / merged.length / 3600e3 : null;
  const tokens = runs.reduce((a, r) => a + r.inputTokens + r.outputTokens, 0);
  const stuck = tasks.filter((x) => x.status === "in_review" && !x.prUrl && Date.now() - +x.updatedAt > 2 * 864e5);

  const parts = [
    repo?.setupStatus === "ready" ? 30 : repo?.setupStatus === "failed" ? 0 : 10,
    Math.round(30 * (1 - failRate)),
    avgReady == null ? 15 : Math.round(avgReady * 0.3),
    stuck.length ? 0 : 10,
  ];
  const score = parts.reduce((a, b) => a + b, 0);
  const tone = score >= 80 ? "var(--ok)" : score >= 50 ? "var(--warn)" : "var(--danger)";

  const recs: { title: string; prompt: string }[] = [];
  if (repo?.setupStatus !== "ready") recs.push({ title: "Fix the environment setup", prompt: "The preview environment isn't verified yet. Find out why setup or tests fail and fix the scripts." });
  if (failRate > 0.25) recs.push({ title: "Make agent runs more reliable", prompt: "Agent runs fail often in this repo. Add or fix a fast test command and clear setup instructions in the README." });
  if (avgReady != null && avgReady < 70) recs.push({ title: "Raise review scores", prompt: "Reviews flag recurring issues. Add lint and type-check scripts so problems are caught before review." });
  for (const s of stuck.slice(0, 3)) recs.push({ title: `Unblock ${ws.taskPrefix}-${s.number}`, prompt: `Task ${ws.taskPrefix}-${s.number} ("${s.title}") has been built but not shipped for days. Summarise what's left.` });

  const stat = (label: string, value: string) => <div className="card p-4"><div className="label">{label}</div><div className="mt-1 text-xl font-semibold">{value}</div></div>;
  return (
    <div>
      <PageHeader title="Health" sub="How reliably this workspace turns requests into merged changes" />
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-4">
        <div className="card p-5 flex items-center gap-6">
          <div className="text-5xl font-semibold" style={{ color: finished.length ? tone : "var(--faint)" }}>{finished.length ? score : "—"}<span className="text-lg text-faint">/100</span></div>
          <p className="text-muted text-[13px] leading-relaxed">{finished.length ? "Environment verified, agent run success, review readiness and nothing left stuck in review. Each counts toward the score." : "No agent work to measure yet. The score appears after the first task runs."}</p>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {stat("Run success", finished.length ? `${Math.round((1 - failRate) * 100)}%` : "—")}
          {stat("Avg readiness", avgReady == null ? "—" : `${avgReady}/100`)}
          {stat("Merged", String(merged.length))}
          {stat("Request → merge", cycle == null ? "—" : `${cycle.toFixed(1)}h`)}
        </div>
        <div className="text-[12px] text-faint">{tokens.toLocaleString()} model tokens used across {runs.length} runs.</div>
        <section>
          <div className="label mb-2">Recommendations</div>
          {recs.length ? (
            <div className="card divide-y divide-line">
              {recs.map((r) => (
                <div key={r.title} className="flex items-center gap-3 px-4 h-12">
                  <span className="flex-1">{r.title}</span>
                  <Link href={`/w/${slug}/tasks?new=${encodeURIComponent(r.prompt)}`} className="btn-secondary h-7">Start task</Link>
                </div>
              ))}
            </div>
          ) : <p className="text-muted text-[13px]">Nothing to fix right now.</p>}
        </section>
      </div>
    </div>
  );
}
