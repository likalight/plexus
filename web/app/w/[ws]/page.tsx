import Link from "next/link";
import { workspaceModels } from "@/lib/workspace-models";
import { and, desc, eq, ne } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember } from "@/lib/authz";
import { Composer } from "@/components/composer";
import { StatusPill, ago } from "@/components/ui";
import { guides } from "@/lib/guides";

const SUGGESTIONS = [
  { title: "Tour the codebase", mode: "ask", body: "Ask what the key features are and where they live.", prompt: "What are the key features in this codebase, and where does each one live?" },
  { title: "Tidy the UX", mode: "plan", body: "Find rough edges in the main flow and propose fixes.", prompt: "Review the main user flow and plan small UX fixes: copy, spacing, empty states and error messages." },
  { title: "Clear a bug", mode: "task", body: "Describe what's broken and let agents find it.", prompt: "Bug: " },
];

export default async function Home({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ draft?: string; mode?: string }> }) {
  const { ws: slug } = await params;
  const { draft, mode } = await searchParams;
  const { ws, user } = await requireMember(slug);
  const allRepos = await db.select({ id: t.repos.id, fullName: t.repos.fullName, setupStatus: t.repos.setupStatus }).from(t.repos).where(eq(t.repos.workspaceId, ws.id));
  const repo = allRepos[0];
  const [first] = await guides(ws);
  const recent = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id), eq(t.tasks.kind, "change")))
    .orderBy(desc(t.tasks.updatedAt)).limit(6);

  return (
    <div className="max-w-3xl mx-auto px-4 md:px-6 pt-16 md:pt-24 pb-16">
      <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight">What should we ship, {(user.name ?? "there").split(" ")[0]}?</h1>
      <p className="mt-2 text-muted">
        {repo ? <>Agents work on <span className="text-text font-mono text-[13px]">{repo.fullName.replace(/^local:.*\//, "local/")}</span>{repo.setupStatus !== "ready" && <> · environment <span className="text-warn">{repo.setupStatus}</span></>}</>
          : <>Connect a repository in <Link className="text-accent" href={`/w/${slug}/settings?tab=repos`}>Settings</Link> to start.</>}
      </p>
      <div className="mt-6"><Composer key={draft ?? ""} ws={slug} defaultModel={ws.defaultModel} initial={draft ?? ""} initialMode={mode === "plan" ? "plan" : mode === "ask" ? "ask" : "task"} repos={allRepos} choices={await workspaceModels(ws.id)} /></div>
      {first && first.steps.some((s) => !s.done) && (
        <Link href={`/w/${slug}/guides`} className="mt-4 flex items-center gap-3 card px-4 h-12 hover:border-line-strong">
          <span className="text-accent text-[13px]">{first.steps.filter((s) => s.done).length} of {first.steps.length}</span>
          <span className="flex-1 text-[13px]">{first.title}: next, {first.steps.find((s) => !s.done)!.label.toLowerCase()}</span>
          <span className="text-[12px] text-muted">Guides</span>
        </Link>
      )}

      <div className="mt-8 grid sm:grid-cols-3 gap-3">
        {SUGGESTIONS.map((s) => (
          <Link key={s.title} href={`/w/${slug}?draft=${encodeURIComponent(s.prompt)}&mode=${s.mode}`} scroll={false} className="card p-3 hover:border-line-strong">
            <div className="text-[13px] font-medium">{s.title}</div>
            <p className="mt-1 text-[12px] text-muted leading-relaxed">{s.body}</p>
          </Link>
        ))}
      </div>

      {recent.length > 0 && (
        <section className="mt-10">
          <div className="label mb-2">Recent</div>
          <div className="card divide-y divide-line">
            {recent.map((r) => (
              <Link key={r.id} href={`/w/${slug}/t/${r.number}`} className="flex items-center gap-3 px-3 h-11 hover:bg-raised/50">
                <span className="font-mono text-[12px] text-faint w-16 shrink-0">{ws.taskPrefix}-{r.number}</span>
                <span className="flex-1 truncate">{r.title}</span>
                <StatusPill status={r.status} />
                <span className="text-[12px] text-faint w-16 text-right hidden sm:block">{ago(r.updatedAt)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
