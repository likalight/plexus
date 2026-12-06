"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Data = {
  agents: { taskId: string; key: string; number: number; title: string; owner: string; status: string; agent: string | null;
    startedAt: string | null; doing: string; model: string | null; files: string[]; watching: string[] }[];
  files: { path: string; tasks: string[] }[];
};

const since = (iso: string | null, now: number) => {
  if (!iso) return "";
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};
const engine = (m: string | null) => !m ? "" : m.startsWith("claude-code:") ? "Claude Code" : m.startsWith("codex:") ? "Codex" : m.startsWith("mock:") ? "Demo model" : m.split(":").pop() ?? m;

/** Live board of every agent in the workspace. Polls every 3s while visible. */
export function Board({ slug, initial }: { slug: string; initial: Data }) {
  const [d, setD] = useState(initial);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const pull = async () => { if (document.visibilityState !== "visible") return; const r = await fetch(`/api/w/${slug}/agents`); if (r.ok) setD(await r.json()); };
    const i = setInterval(pull, 3000); const c = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(i); clearInterval(c); };
  }, [slug]);
  const running = d.agents.filter((a) => a.agent);
  const clash = new Set(d.files.map((f) => f.path));

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-5">
      <div className="flex flex-wrap gap-3 text-[13px]">
        <span className="chip h-7 px-2.5"><span className="h-2 w-2 rounded-full bg-accent live-dot" />{running.length} running</span>
        <span className="chip h-7 px-2.5">{d.agents.length - running.length} waiting on the team</span>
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

      {d.agents.length ? (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
          {d.agents.map((a) => (
            <Link key={a.taskId} href={`/w/${slug}/t/${a.number}`} className={`card p-4 hover:border-line-strong transition-colors block ${a.agent ? "border-accent/40" : ""}`}>
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full shrink-0 ${a.agent ? "bg-accent live-dot" : "bg-line-strong"}`} />
                <span className="font-mono text-[12px] text-muted">{a.key}</span>
                <span className="ml-auto text-[12px] text-muted">{a.owner}</span>
              </div>
              <div className="mt-2 font-medium truncate">{a.title}</div>
              <div className="mt-2 text-[12.5px]">
                {a.agent ? <><span className="text-accent">{a.agent}</span><span className="text-faint"> · {engine(a.model)} · {since(a.startedAt, now)}</span></> : <span className="text-faint">No agent running</span>}
              </div>
              <div className="mt-1 text-[12.5px] text-muted line-clamp-2">{a.doing}</div>
              {a.files.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1">
                  {a.files.slice(0, 6).map((f) => <span key={f} className={`chip font-mono ${clash.has(f) ? "text-warn border-warn/40" : ""}`}>{f}</span>)}
                  {a.files.length > 6 && <span className="chip">+{a.files.length - 6}</span>}
                </div>
              )}
              {a.watching.length > 0 && <div className="mt-3 text-[12px] text-faint">Watching: {a.watching.join(", ")}</div>}
            </Link>
          ))}
        </div>
      ) : (
        <div className="card p-8 text-center text-muted">No tasks in flight. Start one from Home and its agents show up here.</div>
      )}
    </div>
  );
}
