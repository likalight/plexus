import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { PageHeader, Empty, ago } from "@/components/ui";

export default async function Audit({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug, "approver");
  const rows = await db.select({ e: t.auditEvents, n: t.tasks.number }).from(t.auditEvents)
    .leftJoin(t.tasks, eq(t.auditEvents.taskId, t.tasks.id))
    .where(eq(t.auditEvents.workspaceId, ws.id)).orderBy(desc(t.auditEvents.createdAt)).limit(300);
  return (
    <div>
      <PageHeader title="Audit log" sub="Who proposed, approved, merged and changed what" />
      <div className="max-w-4xl mx-auto p-4 md:p-6">
        {rows.length ? (
          <div className="card divide-y divide-line">
            {rows.map(({ e, n }) => (
              <div key={e.id} className="flex items-center gap-3 px-4 h-10 text-[13px]">
                <span className="w-24 shrink-0 text-faint text-[12px]">{ago(e.createdAt)}</span>
                <span className="w-32 shrink-0 truncate">{e.actorLabel}</span>
                <span className="font-mono text-[12px] text-accent/90 flex-1 truncate">{e.action}</span>
                {n != null && <Link href={`/w/${slug}/t/${n}`} className="font-mono text-[12px] text-muted hover:text-text">{ws.taskPrefix}-{n}</Link>}
              </div>
            ))}
          </div>
        ) : <Empty title="No activity yet" body="Every proposal, approval, merge and settings change is recorded here." />}
      </div>
    </div>
  );
}
