import Link from "next/link";
import { workspaceModels } from "@/lib/workspace-models";
import { and, desc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { Composer } from "@/components/composer";
import { PageHeader, ago } from "@/components/ui";
import { userNames } from "@/lib/queries";

/** Ask: questions about the codebase, answered by a read-only agent. Nothing gets changed. */
export default async function Ask({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug);
  const threads = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.kind, "ask")))
    .orderBy(desc(t.tasks.updatedAt)).limit(100);
  const names = await userNames(threads.map((x) => x.createdBy));
  return (
    <div>
      <PageHeader title="Ask" sub="Questions about how the product works, answered from the code" />
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-6">
        <Composer ws={slug} defaultModel={ws.defaultModel} compact initialMode="ask" choices={await workspaceModels(ws.id)} />
        {threads.length > 0 ? (
          <div className="card divide-y divide-line">
            {threads.map((x) => (
              <Link key={x.id} href={`/w/${slug}/t/${x.number}`} className="flex items-center gap-3 px-3 h-12 hover:bg-raised/50">
                <span className="text-accent text-[13px]">?</span>
                <span className="flex-1 truncate text-[13px]">{x.title}</span>
                <span className="text-[12px] text-faint hidden sm:block">{x.createdBy ? names.get(x.createdBy) : ""}</span>
                <span className="text-[12px] text-faint w-16 text-right">{ago(x.updatedAt)}</span>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-[13px] text-muted">Try “What happens when a customer exports invoices?” or “Which pages need sign-in?”. An agent reads the code and answers with the files it used.</p>
        )}
      </div>
    </div>
  );
}
