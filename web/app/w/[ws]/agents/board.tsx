"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Data = {
  repos: { id: string; name: string; tasks: { taskId: string; key: string; number: number; title: string; owner: string; status: string; mode: string;
    files: string[]; watching: string[]; waitingOnApproval: boolean; agents: { name: string; role: string; engine: string; active: boolean; doing: string }[];
    hiveChat: { from: string; to: string | null; body: string }[] }[] }[];
  files: { path: string; tasks: string[] }[]; running: number; waiting: number;
};

/** Live map of the team's agents: repository → task → agents. Polls every 3s while visible. */
export function Board({ slug, initial }: { slug: string; initial: Data }) {
  const [d, setD] = useState(initial);
  useEffect(() => {
    const pull = async () => { if (document.visibilityState !== "visible") return; const r = await fetch(`/api/w/${slug}/agents`); if (r.ok) setD(await r.json()); };
    const i = setInterval(pull, 3000);
    return () => clearInterval(i);
  }, [slug]);
  const clash = new Set(d.files.map((f) => f.path));

  return (
    <div className="max-w-7xl mx-auto p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap gap-3 text-[13px]">
        <span className="chip h-7 px-2.5"><span className="h-2 w-2 rounded-full bg-accent live-dot" />{d.running} agent{d.running === 1 ? "" : "s"} working</span>
        <span className="chip h-7 px-2.5">{d.waiting} task{d.waiting === 1 ? "" : "s"} waiting on the team</span>
        {d.files.length > 0 && <span className="chip h-7 px-2.5 text-warn border-warn/40">⚠ {d.files.length} file{d.files.length === 1 ? "" : "s"} changed by more than one task</span>}
      </div>

      {d.files.length > 0 && (
        <div className="card p-4">
          <div className="label mb-2">Overlaps</div>
          <ul className="space-y-1 text-[13px]">
            {d.files.map((f) => <li key={f.path} className="flex flex-wrap gap-2"><span className="font-mono text-text">{f.path}</span><span className="text-muted">{f.tasks.join(" · ")}</span></li>)}
          </ul>
        </div>
      )}

      {d.repos.length ? d.repos.map((repo) => (
        <section key={repo.id} className="card p-4 overflow-x-auto">
          <div className="flex items-center gap-2 mb-3"><span className="label">Repository</span><span className="font-mono text-[13px]">{repo.name}</span></div>
          <div className="space-y-3">
            {repo.tasks.map((x) => (
              <div key={x.taskId} className="grid md:grid-cols-[minmax(220px,300px)_1fr] gap-3 items-start">
                <Link href={`/w/${slug}/t/${x.number}`} className="rounded-[var(--radius-control)] border border-line bg-bg p-3 hover:border-line-strong block relative md:after:content-[''] md:after:absolute md:after:top-1/2 md:after:-right-3 md:after:w-3 md:after:border-t md:after:border-line-strong">
                  <div className="flex items-center gap-2 text-[12px]"><span className="font-mono text-muted">{x.key}</span><span className="text-faint">· {x.owner}</span>
                    {x.mode !== "full" && <span className="chip ml-auto capitalize">{x.mode}</span>}</div>
                  <div className="mt-1 text-[13.5px] font-medium line-clamp-2">{x.title}</div>
                  {x.waitingOnApproval && <div className="mt-2 text-[12px] text-accent">✋ Waiting for someone to approve</div>}
                  {x.files.length > 0 && <div className="mt-2 flex flex-wrap gap-1">
                    {x.files.slice(0, 4).map((f) => <span key={f} className={`chip font-mono ${clash.has(f) ? "text-warn border-warn/40" : ""}`}>{f}</span>)}
                    {x.files.length > 4 && <span className="chip">+{x.files.length - 4}</span>}</div>}
                  {x.watching.length > 0 && <div className="mt-2 text-[11.5px] text-faint">Watching: {x.watching.join(", ")}</div>}
                </Link>
                <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-2 md:border-l md:border-line-strong md:pl-3">
                  {x.agents.length ? x.agents.map((a) => (
                    <div key={`${a.role}-${a.name}`} className={`rounded-[var(--radius-control)] border p-2.5 ${a.active ? "border-accent/50 bg-accent/5" : "border-line"}`}>
                      <div className="flex items-center gap-1.5 text-[12.5px]">
                        <span className={`h-1.5 w-1.5 rounded-full ${a.active ? "bg-accent live-dot" : "bg-line-strong"}`} />
                        <span className="font-medium">{a.name}</span><span className="text-faint">{a.role}</span>
                        <span className={`ml-auto text-[11px] ${a.active ? "text-accent" : "text-faint"}`}>{a.active ? "Active" : "Idle"}</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-faint truncate">{a.engine}</div>
                      <div className="mt-1 text-[12px] text-muted line-clamp-2">{a.doing}</div>
                    </div>
                  )) : <div className="text-[12px] text-faint p-2">No agent has run yet.</div>}
                  {x.hiveChat.length > 0 && (
                    <Link href={`/w/${slug}/t/${x.number}`} className="sm:col-span-2 xl:col-span-4 rounded-[var(--radius-control)] border border-warn/30 bg-warn/5 p-2.5 block">
                      <div className="text-[11px] uppercase tracking-[0.13em] text-warn mb-1">Hive · live</div>
                      {x.hiveChat.map((m, i) => <div key={i} className="text-[12px] truncate"><span className="font-medium">{m.from}</span><span className="text-faint"> → {m.to ?? "all"}</span> <span className="text-muted">{m.body}</span></div>)}
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )) : <div className="card p-8 text-center text-muted">No tasks in flight. Start one from Home and its agents show up here.</div>}
    </div>
  );
}
