import Link from "next/link";
import { requireMember } from "@/lib/authz";
import { inboxItems } from "@/lib/inbox";
import { Empty, PageHeader, ago } from "@/components/ui";

export default async function Inbox({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws, role, discipline } = await requireMember(slug);
  const items = await inboxItems(ws.id, role, discipline);

  return (
    <div>
      <PageHeader title="Inbox" sub={items.length ? `${items.length} need${items.length === 1 ? "s" : ""} you` : "All caught up"} />
      <div className="max-w-3xl mx-auto p-4 md:p-6">
        {items.length ? (
          <div className="card divide-y divide-line">
            {items.map((it) => (
              <Link key={it.key} href={`/w/${slug}/t/${it.number}`} className="flex items-center gap-3 px-4 py-3 hover:bg-raised/50">
                <span className="h-2 w-2 rounded-full shrink-0" style={{ background: it.tone }} />
                <div className="flex-1 min-w-0">
                  <div className="truncate">{it.title}</div>
                  <div className="text-[12px] text-muted">{it.why}</div>
                </div>
                <span className="font-mono text-[12px] text-faint">{ws.taskPrefix}-{it.number}</span>
                <span className="text-[12px] text-faint w-16 text-right hidden sm:block">{ago(it.at)}</span>
              </Link>
            ))}
          </div>
        ) : <Empty title="All caught up" body="When a plan needs review, the planner has a question, or a build is ready, it shows up here." />}
      </div>
    </div>
  );
}
