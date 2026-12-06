import Link from "next/link";
import { desc, eq, and } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, atLeast } from "@/lib/authz";
import { PageHeader, StatusPill, ago } from "@/components/ui";
import { describe } from "@/lib/automations";
import * as A from "../actions";
import { AutomationForm } from "./form";

export default async function Automations({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ edit?: string; new?: string }> }) {
  const { ws: slug } = await params;
  const { edit, new: fresh } = await searchParams;
  const { ws, role } = await requireMember(slug);
  const canEdit = atLeast(role, "approver");
  const list = await db.select().from(t.automations).where(eq(t.automations.workspaceId, ws.id)).orderBy(desc(t.automations.createdAt));
  const recent = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.source, "automation")))
    .orderBy(desc(t.tasks.createdAt)).limit(8);
  const editing = edit ? list.find((a) => a.id === edit) : undefined;

  return (
    <div>
      <PageHeader title="Automations" sub="Agents that start on a schedule or when something happens">
        {canEdit && !fresh && !editing && <Link href="?new=1" className="btn-primary">New automation</Link>}
      </PageHeader>
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
        {canEdit && (fresh || editing) && <AutomationForm slug={slug} initial={editing ?? null} save={A.saveAutomation.bind(null, slug)} />}

        {list.length === 0 && !fresh && (
          <div className="card p-6 text-center">
            <p className="text-[14px]">No automations yet.</p>
            <p className="text-[13px] text-muted mt-1 max-w-md mx-auto">Run recurring maintenance, triage new issues, or follow up on every merge. Each run is an ordinary task, so the team sees the plan, the preview and the review.</p>
            {canEdit && <Link href="?new=1" className="btn-primary mt-4 inline-flex">Start from a template</Link>}
          </div>
        )}

        {list.length > 0 && (
          <div className="card divide-y divide-line">
            {list.map((a) => (
              <div key={a.id} className="p-4 flex flex-wrap items-start gap-3">
                <span className={`mt-1.5 h-2 w-2 rounded-full ${a.enabled ? "bg-accent" : "bg-line-strong"}`} />
                <div className="flex-1 min-w-48">
                  <div className="font-medium text-[14px]">{a.name}</div>
                  <div className="text-[12px] text-muted mt-0.5">{describe(a)} · {a.mode === "task" ? "plans and builds" : "plans for review"}</div>
                  <p className="text-[12px] text-faint mt-1 line-clamp-2">{a.prompt}</p>
                  <div className="text-[11px] text-faint mt-1.5">
                    {a.runCount} run{a.runCount === 1 ? "" : "s"}{a.lastRunAt && ` · last ${ago(a.lastRunAt)}`}
                    {a.enabled && a.nextRunAt && ` · next ${a.nextRunAt.toISOString().slice(0, 16).replace("T", " ")} UTC`}
                  </div>
                </div>
                {canEdit && (
                  <div className="flex gap-1">
                    <form action={A.runAutomationNow.bind(null, slug, a.id)}><button className="btn-secondary h-7">Run now</button></form>
                    <form action={A.toggleAutomation.bind(null, slug, a.id)}><button className="btn-ghost h-7">{a.enabled ? "Pause" : "Resume"}</button></form>
                    <Link href={`?edit=${a.id}`} className="btn-ghost h-7">Edit</Link>
                    <form action={A.deleteAutomation.bind(null, slug, a.id)}><button className="btn-ghost h-7 text-danger">Delete</button></form>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {recent.length > 0 && (
          <section>
            <div className="label mb-2">Recent runs</div>
            <div className="card divide-y divide-line">
              {recent.map((r) => (
                <Link key={r.id} href={`/w/${slug}/t/${r.number}`} className="flex items-center gap-3 px-3 h-11 hover:bg-raised/50">
                  <span className="font-mono text-[12px] text-faint w-16 shrink-0">{ws.taskPrefix}-{r.number}</span>
                  <span className="flex-1 truncate text-[13px]">{r.title}</span>
                  <StatusPill status={r.status} />
                  <span className="text-[12px] text-faint w-16 text-right hidden sm:block">{ago(r.createdAt)}</span>
                </Link>
              ))}
            </div>
          </section>
        )}
        <p className="text-[12px] text-faint">Scheduled automations fire from the worker, so they run while a worker is up. Automations never merge: an approver still decides.</p>
      </div>
    </div>
  );
}
