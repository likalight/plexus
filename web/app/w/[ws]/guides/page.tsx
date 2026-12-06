import Link from "next/link";
import { requireMember } from "@/lib/authz";
import { guides } from "@/lib/guides";
import { PageHeader } from "@/components/ui";

export default async function Guides({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws } = await requireMember(slug);
  const list = await guides(ws);

  return (
    <div>
      <PageHeader title="Guides" sub="What each workflow does, and what's left to set it up. Progress updates by itself." />
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-3">
        {list.map((g, i) => {
          const done = g.steps.filter((s) => s.done).length;
          const complete = done === g.steps.length;
          return (
            <details key={g.id} open={i === list.findIndex((x) => x.steps.some((s) => !s.done))} className="card group">
              <summary className="list-none cursor-pointer flex items-center gap-3 px-4 h-14">
                <span className={`grid place-items-center h-6 w-6 rounded-full text-[11px] ${complete ? "bg-accent text-accent-ink" : "border border-line-strong text-muted"}`}>{complete ? "✓" : done}</span>
                <span className="flex-1 font-medium">{g.title}</span>
                <span className="text-[12px] text-faint">{done} of {g.steps.length}</span>
                <span className="text-faint transition-transform group-open:rotate-180">⌄</span>
              </summary>
              <div className="px-4 pb-5 grid md:grid-cols-2 gap-5 border-t border-line pt-4">
                <div>
                  <p className="text-[13px] leading-relaxed">{g.what}</p>
                  <ol className="mt-3 space-y-1.5 text-[12.5px] text-muted list-decimal pl-4">
                    {g.example.map((e) => <li key={e}>{e}</li>)}
                  </ol>
                </div>
                <ul className="space-y-1.5">
                  {g.steps.map((s) => (
                    <li key={s.label}>
                      <Link href={s.href} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-[13px] ${s.done ? "border-line text-muted" : "border-line-strong hover:border-accent/50"}`}>
                        <span className={s.done ? "text-accent" : "text-faint"}>{s.done ? "✓" : "○"}</span>
                        <span className={`flex-1 ${s.done ? "line-through decoration-faint" : ""}`}>{s.label}</span>
                        {!s.done && <span className="text-[12px] text-accent">Set up</span>}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          );
        })}
      </div>
    </div>
  );
}
