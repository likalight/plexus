"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Composer } from "@/components/composer";
import { PageHeader, Priority, StatusPill, ago } from "@/components/ui";

type T = {
  id: string; number: number; key: string; title: string; status: string; priority: string; labels: string[];
  kind: string; source: string; updatedAt: string; prState: string | null; readiness: number | null; by: string | null; running: string | null;
  size?: string | null; projectId?: string | null;
};
type Project = { id: string; name: string; color: string };
type Prefs = { sizeBadges?: boolean; cardActivity?: boolean; flatColumns?: boolean; taskIcons?: boolean; density?: "compact" | "standard" };

/** A small emoji that hints at what kind of change a task is. */
export function taskIcon(title: string, kind: string) {
  const s = title.toLowerCase();
  if (kind === "setup") return "🛠️";
  if (/\b(bug|fix|broken|crash|error|fails?)\b/.test(s)) return "🐞";
  if (/\b(design|style|colou?r|layout|ui|css)\b/.test(s)) return "🎨";
  if (/\b(test|qa|e2e|coverage)\b/.test(s)) return "🧪";
  if (/\b(docs?|readme|changelog|copy)\b/.test(s)) return "📝";
  if (/\b(speed|perf|slow|fast)\b/.test(s)) return "⚡";
  if (/\b(security|auth|permission|secret)\b/.test(s)) return "🔒";
  if (/\b(add|new|create|build)\b/.test(s)) return "✨";
  return "🧩";
}

const COLS = [
  { id: "planning", label: "Planning" },
  { id: "in_progress", label: "In progress" },
  { id: "in_review", label: "In review" },
  { id: "done", label: "Done" },
];

export type TaskRow = T;

export function ViewSwitch({ view }: { view: "board" | "list" | "console" }) {
  return (
    <div className="hidden sm:flex rounded-lg border border-line p-0.5">
      {(["board", "list", "console"] as const).map((v) => (
        <Link key={v} href={`?view=${v}`} className={`h-7 px-2.5 rounded-md text-[12px] capitalize flex items-center ${view === v ? "bg-raised text-text" : "text-muted"}`}>{v}</Link>
      ))}
    </div>
  );
}

export function Board({ ws, tasks, defaultModel, draft, view, choices, projects = [], prefs = {} }: {
  choices?: { id: string; label: string }[]; projects?: Project[]; prefs?: Prefs; ws: string; tasks: T[]; defaultModel: string; draft?: string; view: "board" | "list" }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [prio, setPrio] = useState("");
  const [showNew, setShowNew] = useState(!!draft);
  const [showClosed, setShowClosed] = useState(false);
  const [group, setGroup] = useState<"status" | "priority" | "owner" | "project">("status");
  const [project, setProject] = useState("");
  const compact = prefs.density === "compact";
  const pname = (id?: string | null) => projects.find((p) => p.id === id);

  // Light polling keeps the board current while agents move cards.
  useEffect(() => { const i = setInterval(() => router.refresh(), 5000); return () => clearInterval(i); }, [router]);

  const list = useMemo(() => tasks.filter((x) =>
    (showClosed || x.status !== "cancelled") && (!prio || x.priority === prio) &&
    (!project || (project === "none" ? !x.projectId : x.projectId === project)) &&
    (!q || `${x.key} ${x.title} ${x.labels.join(" ")}`.toLowerCase().includes(q.toLowerCase()))), [tasks, q, prio, showClosed, project]);

  return (
    <div>
      <PageHeader title="Tasks" sub={`${list.length} task${list.length === 1 ? "" : "s"}`}>
        <ViewSwitch view={view} />
        <button className="btn-primary" onClick={() => setShowNew((s) => !s)}>New task</button>
      </PageHeader>

      <div className="px-4 md:px-6 py-3 flex flex-wrap items-center gap-2 border-b border-line">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks" className="input h-8 w-full sm:w-64" />
        <select value={prio} onChange={(e) => setPrio(e.target.value)} className="input h-8 w-auto">
          <option value="">Any priority</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        {!!projects.length && (
          <select value={project} onChange={(e) => setProject(e.target.value)} className="input h-8 w-auto" aria-label="Project">
            <option value="">Any project</option><option value="none">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
        <label className="flex items-center gap-1.5 text-[12px] text-muted"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />Show closed</label>
        {view === "board" && (
          <label className="flex items-center gap-1.5 text-[12px] text-muted ml-auto">Group by
            <select value={group} onChange={(e) => setGroup(e.target.value as typeof group)} className="input h-8 w-auto">
              <option value="status">Status</option><option value="priority">Priority</option><option value="owner">Owner</option>{!!projects.length && <option value="project">Project</option>}
            </select>
          </label>
        )}
      </div>

      {showNew && <div className="px-4 md:px-6 pt-4 max-w-3xl"><Composer ws={ws} defaultModel={defaultModel} compact initial={draft ?? ""} choices={choices} /></div>}

      {view === "board" ? (
        <div className="p-4 md:p-6 grid gap-4 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 items-start">
          {(group === "status" ? COLS.map((c) => ({ id: c.id, label: c.label, items: list.filter((x) => x.status === c.id || (c.id === "done" && x.status === "cancelled")) }))
            : group === "priority" ? (["high", "medium", "low"] as const).map((p) => ({ id: p, label: `${p[0].toUpperCase()}${p.slice(1)} priority`, items: list.filter((x) => x.priority === p) }))
            : group === "project" ? [...projects.map((p) => ({ id: p.id, label: p.name, items: list.filter((x) => x.projectId === p.id) })), { id: "none", label: "No project", items: list.filter((x) => !x.projectId) }]
            : [...new Set(list.map((x) => x.by ?? "Integrations"))].map((o) => ({ id: o, label: o, items: list.filter((x) => (x.by ?? "Integrations") === o) }))
          ).map((c) => {
            const items = c.items;
            return (
              <section key={c.id} className={`rounded-xl p-2 min-h-32 ${prefs.flatColumns ? "" : "bg-panel/60 border border-line"}`}>
                <div className="flex items-center justify-between px-1.5 pb-2">
                  {group === "status" ? <StatusPill status={c.id} /> : <span className="text-[12px] font-medium">{c.label}</span>}<span className="text-[12px] text-faint">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.map((x) => <Card key={x.id} ws={ws} x={x} prefs={prefs} project={pname(x.projectId)} />)}
                  {!items.length && <div className="text-center text-faint text-[12px] py-6">Empty</div>}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="p-4 md:p-6">
          <div className="card divide-y divide-line">
            {list.map((x) => (
              <Link key={x.id} href={`/w/${ws}/t/${x.number}`} className={`flex items-center gap-3 px-3 ${compact ? "h-8 text-[13px]" : "h-11"} hover:bg-raised/50`}>
                <Priority p={x.priority} />
                {prefs.taskIcons && <span aria-hidden>{taskIcon(x.title, x.kind)}</span>}
                <span className="font-mono text-[12px] text-faint w-16 shrink-0">{x.key}</span>
                <span className="flex-1 truncate">{x.title}</span>
                {pname(x.projectId) && <span className="chip h-5 hidden md:flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: pname(x.projectId)!.color }} />{pname(x.projectId)!.name}</span>}
                {prefs.sizeBadges !== false && x.size && <span className="chip h-5 font-mono">{x.size}</span>}
                {x.running && <span className="text-[12px] text-accent live-dot">{x.running}…</span>}
                <StatusPill status={x.status} />
                <span className="text-[12px] text-faint w-16 text-right hidden sm:block">{ago(x.updatedAt)}</span>
              </Link>
            ))}
            {!list.length && <div className="p-6 text-center text-muted">No tasks match.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

function Card({ ws, x, prefs, project }: { ws: string; x: T; prefs: Prefs; project?: Project }) {
  const compact = prefs.density === "compact";
  return (
    <Link href={`/w/${ws}/t/${x.number}`} className={`block rounded-lg bg-raised border border-line ${compact ? "p-2" : "p-3"} hover:border-line-strong`}>
      <div className="flex items-center gap-2 text-[11px] text-faint">
        {prefs.taskIcons && <span aria-hidden className="text-[13px]">{taskIcon(x.title, x.kind)}</span>}
        <span className="font-mono">{x.key}</span>
        {prefs.sizeBadges !== false && x.size && <span className="chip h-4 font-mono">{x.size}</span>}
        {project && <span className="chip h-4 flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full" style={{ background: project.color }} />{project.name}</span>}
        {x.kind === "setup" && <span className="chip h-4">setup</span>}
        {x.source !== "web" && <span className="chip h-4">{x.source}</span>}
        <span className="flex-1" /><Priority p={x.priority} />
      </div>
      <div className={`mt-1.5 text-[13px] leading-snug ${compact ? "line-clamp-1" : "line-clamp-3"}`}>{x.title}</div>
      {!compact && <div className="mt-2 flex items-center gap-2 text-[11px] text-faint">
        {x.running ? <span className="text-accent flex items-center gap-1"><span className="h-1.5 w-1.5 rounded-full bg-accent live-dot" />{x.running}</span>
          : prefs.cardActivity !== false ? <span suppressHydrationWarning>{ago(x.updatedAt)}</span> : null}
        {x.readiness != null && <span title="Merge readiness">· {x.readiness}/100</span>}
        {x.prState && <span>· PR {x.prState}</span>}
        <span className="flex-1" />{x.by && <span className="truncate max-w-24">{x.by}</span>}
      </div>}
    </Link>
  );
}
