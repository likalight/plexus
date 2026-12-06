import Link from "next/link";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader, Empty, StatusPill, ago } from "@/components/ui";
import { toggleStar } from "../actions";

export default async function Plans({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ f?: string }> }) {
  const { ws: slug } = await params;
  const { f = "mine" } = await searchParams;
  const { ws, user } = await requireMember(slug);
  const tasks = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.kind, "change")));
  const ids = tasks.map((x) => x.id);
  const plans = ids.length ? await db.select().from(t.plans).where(inArray(t.plans.taskId, ids)).orderBy(desc(t.plans.createdAt)) : [];
  // Latest version per task.
  const byTask = new Map<string, (typeof plans)[number]>();
  for (const p of plans) if (!byTask.has(p.taskId)) byTask.set(p.taskId, p);
  const latest = [...byTask.values()];
  const stars = new Set((await db.select({ taskId: t.planStars.taskId }).from(t.planStars).where(eq(t.planStars.userId, user.id))).map((s) => s.taskId));
  const rows = latest.map((p) => ({ p, task: tasks.find((x) => x.id === p.taskId)! }))
    .filter(({ p, task }) => f === "all" ? true : f === "review" ? !p.approved && task.status === "planning" : f === "starred" ? stars.has(task.id) : task.createdBy === user.id);

  const tabs = [["mine", "My plans"], ["all", "All"], ["review", "To review"], ["starred", "Starred"]];
  return (
    <div>
      <PageHeader title="Plans" sub={`${rows.length} plan${rows.length === 1 ? "" : "s"}`} />
      <div className="max-w-4xl mx-auto p-4 md:p-6">
        <div className="flex gap-1 mb-4">
          {tabs.map(([id, label]) => (
            <Link key={id} href={`?f=${id}`} className={`h-7 px-2.5 rounded-md text-[13px] grid place-items-center ${f === id ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{label}</Link>
          ))}
        </div>
        {rows.length ? (
          <div className="grid sm:grid-cols-2 gap-3">
            {rows.map(({ p, task }) => (
              <div key={p.id} className="card p-4 hover:border-line-strong relative">
                <div className="flex items-center gap-2 text-[12px] text-faint">
                  <span className="font-mono">{ws.taskPrefix}-{task.number}</span><span>v{p.version}</span>
                  <span className="flex-1" />{p.approved ? <span className="text-ok">Approved</span> : <StatusPill status={task.status} />}
                  <form action={toggleStar.bind(null, slug, task.id)} className="relative z-10">
                    <button aria-label={stars.has(task.id) ? "Unstar plan" : "Star plan"} className={`text-[15px] leading-none ${stars.has(task.id) ? "text-warn" : "text-faint hover:text-text"}`}>{stars.has(task.id) ? "★" : "☆"}</button>
                  </form>
                </div>
                <Link href={`/w/${slug}/t/${task.number}`} className="absolute inset-0" aria-label={task.title} />
                <div className="mt-1.5 font-medium">{task.title}</div>
                <p className="mt-1 text-[12px] text-muted line-clamp-3">{p.bodyMd.replace(/[#*_`]/g, "").slice(0, 220)}</p>
                <div className="mt-2 text-[11px] text-faint">{p.variants.length ? `${p.variants.length} options · ` : ""}{ago(p.createdAt)}</div>
              </div>
            ))}
          </div>
        ) : <Empty title={f === "review" ? "Nothing to review" : f === "starred" ? "No starred plans" : "No plans here yet"} body="Start a task in Plan mode from Home and it shows up here." />}
      </div>
    </div>
  );
}
