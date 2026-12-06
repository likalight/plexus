"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TaskState } from "@/lib/queries";
import { Markdown } from "@/components/markdown";
import { Priority, StatusPill, ago } from "@/components/ui";
import { MermaidChart } from "@/components/mermaid";
import { saveAskToMemory } from "../../actions";
import { EFFORTS, MODES, MODE_INFO, agentName, type Mode } from "@/lib/agent-meta";
import { MODEL_CHOICES } from "@/lib/models";

type S = TaskState & { role: "builder" | "approver" | "admin"; viewers: { userId: string; name: string }[] };
type Step = S["steps"][number];
type Msg = S["messages"][number];
type Run = S["runs"][number];

const RUN_LABEL: Record<string, string> = { plan: "Planner", build: "Builder", review: "Reviewer", qa: "QA", setup: "Setup agent", verify: "Verifier", ask: "Agent" };
const STEP_ICON: Record<string, string> = { read: "◇", edit: "✎", run: "›", test: "◉", note: "•", think: "…", overlap: "⚠", approval: "✋" };

export function TaskView({ initial, me, embedded = false }: { initial: S; me: string; embedded?: boolean }) {
  const [s, setS] = useState<S>(initial);
  const [tab, setTab] = useState<string>(initial.task.kind === "setup" ? "env" : initial.task.status === "planning" ? "plan" : initial.task.previewUrl ? "preview" : "review");
  const [err, setErr] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [pane, setPane] = useState<"session" | "details">("session");

  const refetch = useCallback(async () => {
    const r = await fetch(`/api/tasks/${s.task.id}`);
    if (r.ok) setS(await r.json());
  }, [s.task.id]);

  // Live updates by polling: fast while an agent works, slower when idle, paused in background tabs.
  const busy = s.runs.some((r) => r.status === "running" || r.status === "queued");
  useEffect(() => {
    const every = busy ? 2000 : 6000; // presence counts anyone seen in the last 15s, so idle polls must stay well under that
    const i = setInterval(() => { if (document.visibilityState === "visible") refetch(); }, every);
    const onVis = () => { if (document.visibilityState === "visible") refetch(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(i); document.removeEventListener("visibilitychange", onVis); };
  }, [busy, refetch]);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setPending(action); setErr("");
    const r = await fetch(`/api/tasks/${s.task.id}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const j = await r.json().catch(() => ({}));
    setPending(null);
    if (!r.ok) setErr(j.error ?? "Something went wrong");
    if (j.deleted) { window.location.href = `/w/${s.workspace.slug}/tasks`; return; }
    refetch();
  };

  const active = s.runs.find((r) => r.status === "running" || r.status === "queued") ?? null;
  const plan = s.plans[0] ?? null;
  const canApprove = s.role !== "builder";
  const isSetup = s.task.kind === "setup";

  if (s.task.kind === "ask") return <AskView s={s} me={me} active={active} embedded={embedded} onSent={refetch} onCancel={() => act("cancel_run")} />;

  return (
    <div className={`flex flex-col ${embedded ? "h-full" : "h-dvh"}`}>
      <header className={`border-b border-line ${embedded ? "px-4" : "pr-4 pl-14 md:px-6"} py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2`}>
        {embedded ? <Link href={`/w/${s.workspace.slug}/t/${s.task.number}`} className="text-faint hover:text-text text-[12px]" title="Open full page">↗</Link>
          : <><Link href={`/w/${s.workspace.slug}/tasks`} className="text-faint hover:text-text text-[13px]">Tasks</Link><span className="text-faint">/</span></>}
        <span className="font-mono text-[12px] text-muted">{s.task.key}</span>
        <h1 className="text-[15px] font-semibold truncate min-w-0 flex-1">{s.task.title}</h1>
        {s.task.size && <span className="chip h-5 font-mono" title="Size the planner estimated">{s.task.size}</span>}
        <ProjectPicker s={s} act={act} />
        <Priority p={s.task.priority} />
        <StatusPill status={s.task.status} />
        {s.task.createdByName && s.task.kind === "change" && <span className="chip h-6" title="Whose task this is: its agents run on this person's linked plan, if they have one">{s.task.createdBy === me ? "Yours" : s.task.createdByName}</span>}
        <Presence viewers={s.viewers} me={me} />
        <TaskMenu s={s} act={act} active={!!active} me={me} />
      </header>

      <Overlaps s={s} />
      {err && <div className="mx-4 md:mx-6 mt-2 rounded-lg border border-danger/40 bg-danger/10 text-danger text-[13px] px-3 py-2 flex justify-between gap-3"><span>{err}</span><button onClick={() => setErr("")}>×</button></div>}

      <div className="lg:hidden flex gap-1 px-3 py-2 border-b border-line">
        {(["session", "details"] as const).map((p) => (
          <button key={p} onClick={() => setPane(p)} className={`flex-1 h-8 rounded-md text-[13px] ${pane === p ? "bg-raised text-text" : "text-muted"}`}>
            {p === "session" ? `Session${active ? " ·  live" : ""}` : "Plan, preview & review"}
          </button>
        ))}
      </div>
      <div className="flex-1 min-h-0 grid lg:grid-cols-[minmax(340px,440px)_1fr]">
        <div className={`${pane === "session" ? "flex" : "hidden"} lg:flex min-h-0 flex-col`}>
          <Session s={s} me={me} active={active} onCancel={() => act("cancel_run")} onSent={refetch} />
        </div>
        <section className={`${pane === "details" ? "flex" : "hidden"} lg:flex min-h-0 min-w-0 flex-col lg:border-l border-line`}>
          <nav className="flex items-center gap-1 px-3 h-11 border-b border-line overflow-x-auto">
            {(isSetup ? [["env", "Environment"], ["preview", "Preview"], ["shots", "Proof"]] : [["plan", "Plan"], ["preview", "Preview"], ["review", "Review"], ["shots", "Proof"], ["hive", s.task.hive?.on ? "Hive · on" : "Hive"]]).map(([id, label]) => (
              <button key={id} onClick={() => setTab(id)} className={`h-7 px-2.5 rounded-md text-[13px] ${tab === id ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{label}</button>
            ))}
            <span className="flex-1" />
            <Primary s={s} plan={plan} active={!!active} canApprove={canApprove} pending={pending} act={act} />
          </nav>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin">
            {tab === "plan" && <PlanTab key={plan?.id ?? "none"} s={s} plan={plan} active={active} act={act} pending={pending} />}
            {tab === "preview" && <PreviewTab s={s} act={act} />}
            {tab === "review" && <ReviewTab s={s} act={act} active={!!active} />}
            {tab === "shots" && <Proof s={s} />}
            {tab === "env" && <EnvTab s={s} act={act} />}
            {tab === "hive" && <HiveTab key={JSON.stringify(s.task.hive ?? null)} s={s} act={act} />}
          </div>
        </section>
      </div>
    </div>
  );
}

/** Teammates' tasks changing the same files: catch the collision now, not at merge. */
function Overlaps({ s }: { s: S }) {
  if (!s.overlaps?.length) return null;
  return (
    <div className="mx-4 md:mx-6 mt-2 rounded-lg border border-warn/40 bg-warn/10 text-[13px] px-3 py-2 space-y-1" role="status">
      {s.overlaps.map((o) => (
        <div key={o.taskId} className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-warn">⚠ Overlaps with</span>
          <Link href={`/w/${s.workspace.slug}/t/${o.number}`} className="font-mono text-text underline underline-offset-2">{o.key}</Link>
          <span className="text-muted truncate max-w-[24ch]">{o.title}</span>
          <span className="text-muted">({o.owner})</span>
          <span className="text-muted">· both change</span>
          <span className="font-mono text-[12px] text-text">{o.files.slice(0, 4).join(", ")}{o.files.length > 4 ? ` +${o.files.length - 4}` : ""}</span>
        </div>
      ))}
      <p className="text-[12px] text-muted">Each builds on its own branch, so nothing breaks now, but the second one to merge may conflict. Agree who goes first in the chat, or narrow one plan.</p>
    </div>
  );
}

function Presence({ viewers, me }: { viewers: S["viewers"]; me: string }) {
  const others = viewers.filter((v) => v.userId !== me);
  if (!others.length) return null;
  return (
    <div className="flex -space-x-1.5" title={`Also here: ${others.map((o) => o.name).join(", ")}`}>
      {others.slice(0, 4).map((v) => (
        <span key={v.userId} className="grid place-items-center h-6 w-6 rounded-full bg-accent/20 text-accent text-[11px] font-semibold ring-2 ring-bg">{v.name.slice(0, 1).toUpperCase()}</span>
      ))}
    </div>
  );
}

function ProjectPicker({ s, act }: { s: S; act: (a: string, x?: Record<string, unknown>) => void }) {
  const cur = s.projects.find((p) => p.id === s.task.projectId);
  const [name, setName] = useState("");
  return (
    <details className="relative">
      <summary className="list-none cursor-pointer chip h-6 gap-1.5" title="Project">
        <span className="h-2 w-2 rounded-full" style={{ background: cur?.color ?? "var(--faint)" }} />{cur?.name ?? "No project"}
      </summary>
      <div className="absolute right-0 mt-1 w-56 card p-1 z-20 text-[13px]">
        <button onClick={() => act("set", { projectId: null })} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised text-muted">No project</button>
        {s.projects.map((p) => (
          <button key={p.id} onClick={() => act("set", { projectId: p.id })} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised flex items-center gap-2">
            <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />{p.name}{p.id === cur?.id && <span className="ml-auto text-accent">✓</span>}
          </button>
        ))}
        <div className="h-px bg-line my-1" />
        <form className="flex gap-1 p-1" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { act("create_project", { name: name.trim(), color: PROJECT_COLORS[s.projects.length % PROJECT_COLORS.length] }); setName(""); } }}>
          <label htmlFor="new-project" className="sr-only">New project</label>
          <input id="new-project" value={name} onChange={(e) => setName(e.target.value)} placeholder="New project" className="input h-7 text-[12px] flex-1" />
          <button className="btn-secondary h-7 px-2 text-[12px]">Add</button>
        </form>
      </div>
    </details>
  );
}
const PROJECT_COLORS = ["#c6f432", "#5eead4", "#a78bfa", "#f5b84b", "#f87171", "#60a5fa"];

function TaskMenu({ s, act, active, me }: { s: S; act: (a: string, x?: Record<string, unknown>) => void; active: boolean; me: string }) {
  const [copied, setCopied] = useState("");
  const copy = async (what: string, text: string) => { try { await navigator.clipboard.writeText(text); setCopied(what); setTimeout(() => setCopied(""), 1500); } catch { /* clipboard blocked */ } };
  const path = `/w/${s.workspace.slug}/t/${s.task.number}`;
  const canDelete = s.role === "admin" || s.task.createdBy === me;
  return (
    <details className="relative">
      <summary className="list-none btn-ghost h-7 px-2 cursor-pointer" aria-label="Task actions">•••</summary>
      <div className="absolute right-0 mt-1 w-56 card p-1 z-20 text-[13px]">
        {s.task.branch && <button onClick={() => copy("branch", s.task.branch!)} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">{copied === "branch" ? "Copied branch name" : "Copy branch name"}</button>}
        <button onClick={() => copy("link", `${window.location.origin}${path}`)} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">{copied === "link" ? "Copied link" : "Copy link"}</button>
        <a href={path} target="_blank" rel="noreferrer" className="block px-2 py-1.5 rounded hover:bg-raised">Open in new tab</a>
        {active && <button onClick={() => act("cancel_run")} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">Stop agent</button>}
        {s.task.kind === "change" && s.team.filter((m) => m.userId !== s.task.createdBy).length > 0 && <>
          <div className="h-px bg-line my-1" />
          <div className="px-2 pt-1 pb-0.5 label">Hand off to</div>
          {s.team.filter((m) => m.userId !== s.task.createdBy).map((m) => (
            <button key={m.userId} onClick={() => act("handoff", { to: m.userId })} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">{m.name}{m.userId === me ? " (me)" : ""}</button>
          ))}
        </>}
        <div className="h-px bg-line my-1" />
        <div className="px-2 pt-1 pb-0.5 label">Size</div>
        <div className="flex gap-1 px-2 pb-1">
          {(["S", "M", "L", "XL"] as const).map((z) => (
            <button key={z} onClick={() => act("set", { size: s.task.size === z ? null : z })} className={`h-6 px-2 rounded font-mono text-[12px] ${s.task.size === z ? "bg-accent/15 text-accent" : "text-muted hover:text-text border border-line"}`}>{z}</button>
          ))}
        </div>
        <div className="h-px bg-line my-1" />
        {(["high", "medium", "low"] as const).map((p) => (
          <button key={p} onClick={() => act("set", { priority: p })} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised capitalize">{p} priority</button>
        ))}
        <div className="h-px bg-line my-1" />
        <button onClick={() => act("archive", { archived: !s.task.archived })} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">{s.task.archived ? "Unarchive" : "Archive"}</button>
        {s.task.status === "cancelled"
          ? <button onClick={() => act("reopen")} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised">Reopen</button>
          : <button onClick={() => act("close")} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised text-danger">Close and remove sandbox</button>}
        {canDelete && <button onClick={() => { if (window.confirm(`Delete ${s.task.key}? Its plan, messages, runs and captures are removed. This can't be undone.`)) act("delete"); }} className="w-full text-left px-2 py-1.5 rounded hover:bg-raised text-danger">Delete task</button>}
      </div>
    </details>
  );
}

/** The one obvious next step for this task, given its state and the viewer's role. */
function Primary({ s, plan, active, canApprove, pending, act }: { s: S; plan: S["plans"][number] | null; active: boolean; canApprove: boolean; pending: string | null; act: (a: string, x?: Record<string, unknown>) => void }) {
  if (active) return null;
  const t = s.task;
  if (t.kind === "setup") return <button className="btn-secondary" disabled={!!pending} onClick={() => act("rerun_setup")}>Rerun setup</button>;
  const isPlanDoc = t.labels.includes("plan") && !t.labels.includes("automation");
  if (t.status === "planning" && plan && isPlanDoc) return <CreateTaskButton s={s} pending={pending} />;
  if (t.status === "planning" && plan && !plan.approved) return <button className="btn-primary" disabled={!!pending} onClick={() => act("approve_plan", { variant: plan.variants.length ? 0 : null })}>Approve & build</button>;
  const locked = s.gate.applies && s.gate.locked;
  const lockNote = locked && <span className="text-[12px] text-warn max-w-64 truncate" title={s.gate.reason ?? ""}>🔒 {s.gate.reason}</span>;
  if (t.status === "in_review" && !t.prUrl) {
    return s.repo?.isLocal
      ? <span className="flex items-center gap-2">
          {canApprove && lockNote}
          <a className="btn-secondary" href={`/api/tasks/${t.id}/diff?download=1`}>Patch</a>
          {canApprove && <button className="btn-primary" disabled={!!pending || locked} onClick={() => act("accept_local")}>Accept change</button>}
        </span>
      : t.prRequestedBy && !canApprove ? <span className="text-[12px] text-muted">PR requested · waiting for an approver</span>
      : <button className="btn-primary" disabled={!!pending} onClick={() => act("open_pr")}>{pending === "open_pr" ? "Opening…" : t.prRequestedBy ? `Open requested ${prWord(s)}` : s.prNeedsApproval ? `Request ${prWord(s)}` : `Open ${prWord(s)}`}</button>;
  }
  if (t.prState === "open") {
    return canApprove
      ? <span className="flex items-center gap-2">{lockNote}<button className="btn-primary" disabled={!!pending || locked} onClick={() => act("merge")}>{pending === "merge" ? "Merging…" : "Approve & merge"}</button></span>
      : <span className="text-[12px] text-muted">Waiting for an approver</span>;
  }
  if (t.prState === "merged" && canApprove && !s.repo?.isLocal) return <button className="btn-secondary" disabled={!!pending} onClick={() => act("revert")}>Revert</button>;
  return null;
}

function CreateTaskButton({ s, pending }: { s: S; pending: string | null }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    const r = await fetch(`/api/tasks/${s.task.id}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "create_task_from_plan" }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.number) window.location.href = `/w/${s.workspace.slug}/t/${j.number}`;
    else { setBusy(false); alert(j.error ?? "Could not create the task"); }
  };
  return <button className="btn-primary" disabled={busy || !!pending} onClick={go}>{busy ? "Creating…" : "Create task from plan"}</button>;
}

/* ---------- Ask: a question thread ---------- */

function AskView({ s, me, active, embedded, onSent, onCancel }: { s: S; me: string; active: Run | null; embedded: boolean; onSent: () => void; onCancel: () => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [s.messages.length, s.steps.length]);
  const send = async (text = v) => {
    if (!text.trim() || busy) return;
    setBusy(true);
    await fetch(`/api/tasks/${s.task.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: text }) });
    setV(""); setBusy(false); onSent();
  };
  const toTask = async (prompt: string) => {
    const r = await fetch(`/api/w/${s.workspace.slug}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, mode: "task" }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.number) window.location.href = `/w/${s.workspace.slug}/t/${j.number}`;
  };
  const steps = active ? s.steps.filter((x) => x.runId === active.id) : [];
  const failed = s.runs.at(-1)?.status === "failed" ? s.runs.at(-1) : null;
  return (
    <div className={`flex flex-col ${embedded ? "h-full" : "h-dvh"}`}>
      <header className={`border-b border-line ${embedded ? "px-4" : "pr-4 pl-14 md:px-6"} py-2.5 flex items-center gap-3`}>
        <Link href={`/w/${s.workspace.slug}/ask`} className="text-faint hover:text-text text-[13px]">Ask</Link>
        <span className="text-faint">/</span>
        <h1 className="text-[15px] font-semibold truncate flex-1">{s.task.title}</h1>
        <Presence viewers={s.viewers} me={me} />
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin">
        <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
          {s.messages.filter((m) => m.author !== "system").map((m, i, all) => m.author === "user" ? (
            <div key={m.id} className="flex justify-end">
              <div className="max-w-[85%] rounded-xl px-3 py-2 bg-accent/12 border border-accent/25">
                <div className="text-[11px] text-faint mb-0.5">{m.userName ?? "Teammate"} · {ago(m.createdAt)}</div>
                <div className="text-[14px] whitespace-pre-wrap">{m.body}</div>
              </div>
            </div>
          ) : (
            <div key={m.id} className="space-y-2">
              <div className="text-[11px] text-faint">Agent · {ago(m.createdAt)}</div>
              <div className="text-[14px] leading-relaxed"><Markdown text={m.body} /></div>
              {!!m.meta?.sources?.length && (
                <div className="flex flex-wrap gap-1.5">
                  {m.meta.sources.map((x) => <span key={x.path} title={x.note} className="chip font-mono text-[11px]">{x.path}</span>)}
                </div>
              )}
              {i === all.length - 1 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {(m.meta?.followUps ?? []).map((f) => <button key={f} onClick={() => send(f)} className="btn-ghost h-7 text-[12px] border border-line">{f}</button>)}
                  <button onClick={() => toTask(`${s.messages.filter((x) => x.author === "user").at(-1)?.body ?? s.task.title}\n\nContext from Ask:\n${m.body.slice(0, 3000)}`)} className="btn-secondary h-7 text-[12px]">Turn into a task</button>
                  <SaveToMemory slug={s.workspace.slug} messageId={m.id} />
                </div>
              )}
            </div>
          ))}
          {active && (
            <div className="rounded-lg border border-line bg-panel px-3 py-2 space-y-1">
              <Elapsed since={active.startedAt ?? active.createdAt} label="Agent" queued={active.status === "queued"} />
              {steps.slice(-6).map((st) => <StepRow key={st.id} st={st} />)}
            </div>
          )}
          {failed && !active && <div className="text-[13px] text-danger">{failed.error}</div>}
          <div ref={end} />
        </div>
      </div>
      <div className="border-t border-line p-3">
        <div className="max-w-3xl mx-auto card p-2">
          <textarea value={v} onChange={(e) => setV(e.target.value)} rows={2} placeholder={active ? "Add to your question; the agent reads it before its next step" : "Ask a follow-up"}
            onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
            if (e.key === "Escape" && active) { e.preventDefault(); onCancel(); }
          }}
            className="w-full resize-none bg-transparent outline-none text-[14px] leading-relaxed placeholder:text-faint" />
          <div className="flex items-center gap-2">
            <span className="text-[12px] text-faint flex-1">Read-only: Ask never changes your code.</span>
            {active && <button onClick={onCancel} className="btn-ghost h-7 text-danger">Stop</button>}
            <button onClick={() => send()} disabled={!v.trim() || busy} className="btn-primary h-7">Send</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- left: shared agent session ---------- */

type Item = { at: number; kind: "msg"; m: Msg } | { at: number; kind: "run"; r: Run; steps: Step[] };

function Session({ s, me, active, onCancel, onSent }: { s: S; me: string; active: Run | null; onCancel: () => void; onSent: () => void }) {
  const end = useRef<HTMLDivElement>(null);
  const items = useMemo(() => {
    const out: Item[] = s.messages.map((m) => ({ at: +new Date(m.createdAt), kind: "msg" as const, m }));
    for (const r of s.runs) out.push({ at: +new Date(r.startedAt ?? r.createdAt), kind: "run", r, steps: s.steps.filter((x) => x.runId === r.id) });
    return out.sort((a, b) => a.at - b.at);
  }, [s.messages, s.runs, s.steps]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [items.length, s.steps.length]);

  return (
    <section className="flex-1 min-h-0 flex flex-col">
      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-4 py-4 space-y-3">
        <div className="text-[12px] text-faint">Created {ago(s.task.createdAt)}{s.task.createdByName && ` by ${s.task.createdByName}`}{s.task.source !== "web" && ` from ${s.task.source}`}</div>
        {!!s.task.images?.length && (
          <div className="flex flex-wrap gap-2 justify-end">
            {s.task.images.map((p) => (
              <a key={p} href={`/api/artifacts/${p}`} target="_blank" rel="noreferrer" title="Attached image">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/api/artifacts/${p}`} alt="Attached image" className="h-20 w-20 rounded-lg object-cover border border-line" />
              </a>
            ))}
          </div>
        )}
        {items.map((it) => it.kind === "msg" ? <Bubble key={it.m.id} m={it.m} s={s} me={me} onSent={onSent} /> : <RunBlock key={it.r.id} r={it.r} steps={it.steps} taskId={s.task.id} />)}
        <div ref={end} />
      </div>
      <Approvals s={s} onDone={onSent} />
      <SessionInput s={s} active={active} onCancel={onCancel} onSent={onSent} />
    </section>
  );
}

function Bubble({ m, s, me, onSent }: { m: Msg; s: S; me: string; onSent: () => void }) {
  if (m.author === "system") return <div className="text-[12px] text-muted border-l-2 border-line pl-3 whitespace-pre-wrap">{m.body}</div>;
  if (m.meta?.questions?.length) return <Questions m={m} s={s} me={me} onSent={onSent} />;
  const agent = m.author === "agent";
  return (
    <div className={agent ? "" : "flex justify-end"}>
      <div className={`max-w-[92%] rounded-xl px-3 py-2 ${agent ? "bg-raised border border-line" : "bg-accent/12 border border-accent/25"}`}>
        <div className="text-[11px] text-faint mb-0.5">{agent ? "Agent" : m.userName ?? "Teammate"} · {ago(m.createdAt)}</div>
        <div className="text-[13px] leading-relaxed whitespace-pre-wrap">{m.body}</div>
      </div>
    </div>
  );
}

const AREA_LABEL: Record<string, string> = { product: "Product", design: "Design", engineering: "Engineering" };
const LETTERS = "ABCD";

/**
 * The planner's questions, split by discipline. Each question is tagged (Q1, Q2…) and its options lettered,
 * so anyone can answer here or reply "Q2: B" in the chat. Planning starts once every question has an answer.
 */
function Questions({ m, s, me, onSent }: { m: Msg; s: S; me: string; onSent: () => void }) {
  const qs = m.meta!.questions!;
  const answers = m.meta?.answers ?? {};
  const areas = (["product", "design", "engineering"] as const).filter((a) => qs.some((q) => (q.area ?? "product") === a));
  const mine = areas.includes(s.myDiscipline as (typeof areas)[number]) ? s.myDiscipline : areas[0];
  const [area, setArea] = useState<string>(mine);
  const [other, setOther] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const done = !!m.meta?.answered;
  const left = qs.filter((q) => !answers[q.id]).length;
  const post = async (key: string, payload: Record<string, unknown>) => {
    setBusy(key);
    await fetch(`/api/tasks/${s.task.id}/answers`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messageId: m.id, ...payload }) });
    setBusy(null); onSent();
  };
  const answer = (qid: string, value: string, letter?: string) => post(qid, { answers: { [qid]: { value, letter } } });
  const shown = qs.filter((q) => (q.area ?? "product") === area);
  const owners = (a: string) => s.team.filter((x) => x.discipline === a);
  return (
    <div className="rounded-xl border border-accent/30 bg-accent/[0.04] p-3">
      <div className="flex items-center gap-2 mb-2">
        <span className="text-[13px] flex-1">{m.body}</span>
        <span className="text-[11px] text-faint">{done ? "All answered" : `${left} open`}</span>
      </div>
      <div className="flex gap-1 mb-3 flex-wrap">
        {areas.map((a) => {
          const open = qs.filter((q) => (q.area ?? "product") === a && !answers[q.id]).length;
          return (
            <button key={a} onClick={() => setArea(a)} className={`h-7 px-2.5 rounded-md text-[12px] border ${area === a ? "border-accent/50 bg-accent/10 text-text" : "border-line text-muted hover:text-text"}`}>
              {AREA_LABEL[a]}{a === s.myDiscipline && " · you"}{open > 0 && <span className="ml-1.5 text-accent">{open}</span>}
            </button>
          );
        })}
      </div>
      <div className="text-[11px] text-faint mb-2">
        For {owners(area).length ? owners(area).map((o) => o.userId === me ? "you" : o.name).join(", ") : `whoever owns ${AREA_LABEL[area].toLowerCase()}`}
      </div>
      <div className="space-y-4">
        {shown.map((q) => {
          const a = answers[q.id];
          return (
            <fieldset key={q.id} disabled={done || !!busy}>
              <legend className="text-[13px] font-medium"><span className="font-mono text-[11px] text-accent mr-1.5 rounded bg-accent/10 px-1 py-0.5">{q.tag ?? q.id.toUpperCase()}</span>{q.title}</legend>
              <p className="text-[12px] text-muted mt-1 mb-2">{q.prompt}</p>
              <div className="grid gap-1.5">
                {q.options.map((o, i) => {
                  const on = a?.value === o.label;
                  return (
                    <button key={o.label} onClick={() => answer(q.id, o.label, LETTERS[i])}
                      className={`text-left flex gap-2.5 rounded-lg border px-3 py-2 ${on ? "border-accent/60 bg-accent/[0.08]" : "border-line hover:border-line-strong"} disabled:cursor-default`}>
                      <span className={`grid place-items-center h-5 w-5 shrink-0 rounded text-[11px] font-semibold ${on ? "bg-accent text-black" : "bg-raised text-muted"}`}>{LETTERS[i]}</span>
                      <span className="min-w-0">
                        <span className="text-[13px]">{o.label}</span>
                        {o.recommended && <span className="ml-2 text-[11px] text-accent">Recommended</span>}
                        {o.detail && <span className="block text-[12px] text-muted">{o.detail}</span>}
                      </span>
                    </button>
                  );
                })}
                {!a && !done && (
                  <form onSubmit={(e) => { e.preventDefault(); if (other[q.id]?.trim()) answer(q.id, other[q.id]); }} className="flex gap-2 rounded-lg border border-line px-3 py-1.5">
                    <input value={other[q.id] ?? ""} onChange={(e) => setOther({ ...other, [q.id]: e.target.value })} placeholder="Something else"
                      className="flex-1 bg-transparent outline-none text-[13px] placeholder:text-faint" />
                    {other[q.id]?.trim() && <button className="text-[12px] text-accent">Answer</button>}
                  </form>
                )}
              </div>
              {a && <div className="mt-1.5 text-[11px] text-faint">Answered by {a.by === me ? "you" : a.byName} · {ago(a.at)}</div>}
            </fieldset>
          );
        })}
      </div>
      {!done && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-[12px] text-faint flex-1">Tip: reply “{qs[0]?.tag ?? "Q1"}: A” in the chat to answer from anywhere.</span>
          <button className="btn-ghost h-7 text-[12px]" disabled={!!busy} onClick={() => post("fill", { fillRest: true })}>Use recommended for the rest & plan</button>
        </div>
      )}
      {done && <div className="mt-3 text-[12px] text-faint">Answered. The planner is using these decisions.</div>}
    </div>
  );
}

function RunBlock({ r, steps, taskId }: { r: Run; steps: Step[]; taskId: string }) {
  const live = r.status === "running" || r.status === "queued";
  const [open, setOpen] = useState(live);
  useEffect(() => { if (live) setOpen(true); }, [live]);
  const dur = r.startedAt ? Math.round(((r.finishedAt ? +new Date(r.finishedAt) : Date.now()) - +new Date(r.startedAt)) / 1000) : 0;
  const color = r.status === "failed" ? "var(--danger)" : live ? "var(--accent)" : r.status === "cancelled" ? "var(--faint)" : "var(--ok)";
  return (
    <div className="rounded-lg border border-line bg-panel">
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-center gap-2 px-3 h-9 text-[13px]">
        <span className={`h-2 w-2 rounded-full ${live ? "live-dot" : ""}`} style={{ background: color }} />
        <span className="font-medium">{r.lane ?? agentName(taskId, r.kind)}</span><span className="text-muted">{" · "}{r.lane ? "Hive" : RUN_LABEL[r.kind] ?? r.kind}</span>
        <span suppressHydrationWarning className="text-faint text-[12px]">{r.status === "queued" ? "queued" : live ? "working" : r.status} · {dur > 59 ? `${Math.floor(dur / 60)}m ${dur % 60}s` : `${dur}s`} · {steps.length} steps</span>
        <span className="flex-1" /><span className="text-faint text-[11px] font-mono truncate max-w-28">{r.model.split(":").pop()}</span>
      </button>
      {open && (
        <div className="border-t border-line px-3 py-2 space-y-1 max-h-80 overflow-y-auto scroll-thin">
          {steps.map((st) => <StepRow key={st.id} st={st} />)}
          {r.error && <div className="text-[12px] text-danger whitespace-pre-wrap">{r.error}</div>}
          {!steps.length && !r.error && <div className="text-[12px] text-faint">{r.status === "queued" ? "Waiting for a worker to pick this up…" : live ? "Starting sandbox…" : "No steps."}</div>}
        </div>
      )}
    </div>
  );
}

function StepRow({ st }: { st: Step }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="text-[12px]">
      <button onClick={() => st.detail && setOpen((o) => !o)} className={`w-full text-left flex gap-2 ${st.detail ? "cursor-pointer" : "cursor-default"}`}>
        <span className="w-3 text-center" style={{ color: st.kind === "overlap" ? "var(--warn)" : st.ok ? "var(--faint)" : "var(--danger)" }}>{STEP_ICON[st.kind] ?? "•"}</span>
        <span className={`flex-1 ${st.kind === "think" ? "text-muted italic" : st.ok ? "text-text/90" : "text-danger"} ${st.kind === "run" ? "font-mono" : ""} break-words`}>{st.summary}</span>
      </button>
      {open && st.detail && <pre className="mt-1 ml-5 max-h-60 overflow-auto rounded bg-bg border border-line p-2 text-[11px] whitespace-pre-wrap scroll-thin">{st.detail}</pre>}
    </div>
  );
}

function Elapsed({ since, label, queued }: { since: string | Date; label: string; queued?: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, []);
  const s = Math.max(0, Math.round((now - +new Date(since)) / 1000));
  const t = s > 59 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
  if (queued) {
    return <span className={`text-[12px] flex items-center gap-1.5 ${s > 30 ? "text-warn" : "text-muted"}`}><span className="h-1.5 w-1.5 rounded-full bg-warn" />
      <span suppressHydrationWarning>{s > 30 ? `Waiting ${t} for a worker. Is the agent worker running?` : `${label} queued · ${t}`}</span></span>;
  }
  return <span className="text-[12px] text-muted flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-accent live-dot" /><span suppressHydrationWarning>{label} working · {t}</span></span>;
}

function SessionInput({ s, active, onCancel, onSent }: { s: S; active: Run | null; onCancel: () => void; onSent: () => void }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const canWrite = s.task.status !== "done" && s.task.status !== "cancelled";
  const hint = active ? `Steer the ${RUN_LABEL[active.kind] ?? "agent"} agent. It reads new messages before its next step.`.replace("agent agent", "agent")
    : s.task.kind === "setup" ? "Tell the setup agent what to change; it will redo setup and verify again."
    : s.task.status === "planning" ? "Comment on the plan to get a revised version."
    : "Ask for changes; the builder picks up where it left off.";
  const send = async () => {
    if (!v.trim() || busy) return;
    setBusy(true);
    await fetch(`/api/tasks/${s.task.id}/messages`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: v }) });
    setV(""); setBusy(false); onSent();
  };
  if (!canWrite) return <div className="border-t border-line px-4 py-3 text-[12px] text-faint">This task is {s.task.status === "done" ? "done" : "closed"}.</div>;
  return (
    <div className="border-t border-line p-3">
      <div className="card p-2">
        <textarea value={v} onChange={(e) => setV(e.target.value)} rows={2} placeholder={hint}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
            if (e.key === "Escape" && active) { e.preventDefault(); onCancel(); }
          }}
          className="w-full resize-none bg-transparent outline-none text-[13px] leading-relaxed placeholder:text-faint" />
        <div className="flex items-center gap-2">
          {active && <Elapsed since={active.startedAt ?? active.createdAt} label={RUN_LABEL[active.kind] ?? "Agent"} queued={active.status === "queued"} />}
          {active && <button onClick={onCancel} className="btn-ghost h-7 text-danger" title="Esc">Stop</button>}
          {!active && s.task.kind === "change" && <AgentControls s={s} onChanged={onSent} />}
          <span className="flex-1" />
          <button onClick={send} disabled={!v.trim() || busy} className="btn-primary h-7">Send</button>
        </div>
      </div>
    </div>
  );
}

/** The task's agent: which coding agent and model, how hard it thinks, and what it may do without asking. */
function AgentControls({ s, onChanged }: { s: S; onChanged: () => void }) {
  const set = async (x: Record<string, string>) => {
    await fetch(`/api/tasks/${s.task.id}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "set", ...x }) });
    onChanged();
  };
  const model = s.task.model ?? "";
  const known = MODEL_CHOICES.some((m) => m.id === model);
  const mode = (s.task.agentMode ?? "full") as Mode;
  const pill = "h-7 rounded-[var(--radius-control)] border border-line bg-bg px-2 text-[12px] text-muted hover:border-line-strong";
  return (
    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
      <label className="sr-only" htmlFor="agent-model">Agent and model</label>
      <select id="agent-model" value={known ? model : ""} onChange={(e) => e.target.value && set({ model: e.target.value })} className={`${pill} max-w-44`} title="Agent and model">
        {!known && <option value="">{model ? model.replace(/^[\w-]+:/, "") : "Workspace default"}</option>}
        {MODEL_CHOICES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      <label className="sr-only" htmlFor="agent-effort">Effort</label>
      <select id="agent-effort" value={s.task.effort ?? "medium"} onChange={(e) => set({ effort: e.target.value })} className={pill} title="How hard the agent thinks">
        {EFFORTS.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)} effort</option>)}
      </select>
      <label className="sr-only" htmlFor="agent-mode">Permission mode</label>
      <select id="agent-mode" value={mode} onChange={(e) => set({ agentMode: e.target.value })} className={pill} title={MODE_INFO[mode].hint}>
        {MODES.map((m) => <option key={m} value={m}>{MODE_INFO[m].label}: {MODE_INFO[m].hint}</option>)}
      </select>
    </div>
  );
}

/** An agent is waiting for the team's OK (Request or Allow mode). Anyone on the task can answer. */
function Approvals({ s, onDone }: { s: S; onDone: () => void }) {
  const [busy, setBusy] = useState("");
  if (!s.approvals?.length) return null;
  const answer = async (id: string, approve: boolean) => {
    setBusy(id);
    await fetch(`/api/tasks/${s.task.id}/actions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "approval", approvalId: id, approve }) });
    setBusy(""); onDone();
  };
  return (
    <div className="border-t border-line px-3 pt-3 space-y-2" role="region" aria-label="Waiting for approval">
      {s.approvals.map((a) => (
        <div key={a.id} className="rounded-lg border border-accent/40 bg-accent/5 p-3">
          <div className="text-[12px] text-accent">{agentName(s.task.id, "build")} wants to {a.kind === "command" ? "run a command" : "change a file"}</div>
          <div className="mt-1 text-[13px] font-mono break-all">{a.summary}</div>
          {a.detail && a.kind === "edit" && <pre className="mt-2 max-h-32 overflow-auto rounded bg-bg border border-line p-2 text-[11px] whitespace-pre-wrap scroll-thin">{a.detail}</pre>}
          <div className="mt-2 flex gap-2">
            <button disabled={!!busy} onClick={() => answer(a.id, true)} className="btn-primary h-7">Approve</button>
            <button disabled={!!busy} onClick={() => answer(a.id, false)} className="btn-secondary h-7">Decline</button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Hive: several named agents build this task side by side toward a shared goal, and talk to each other. */
function HiveTab({ s, act }: { s: S; act: (a: string, x?: Record<string, unknown>) => void }) {
  const h = s.task.hive;
  const [on, setOn] = useState(!!h?.on);
  const [cap, setCap] = useState(h?.cap ?? 3);
  const [goal, setGoal] = useState(h?.goal ?? "");
  const [criteria, setCriteria] = useState((h?.criteria ?? []).map((c) => c.text).join("\n"));
  const dirty = on !== !!h?.on || cap !== (h?.cap ?? 3) || goal !== (h?.goal ?? "") || criteria !== (h?.criteria ?? []).map((c) => c.text).join("\n");
  const save = () => act("hive", { on, cap, goal, criteria: criteria.split("\n").map((x) => x.trim()).filter(Boolean) });
  const lanes = s.runs.filter((r) => r.lane);
  const round = lanes.length ? Math.max(...lanes.map((r) => +new Date(r.createdAt))) : 0;
  const current = lanes.filter((r) => +new Date(r.createdAt) > round - 5_000);
  const met = (h?.criteria ?? []).filter((c) => c.met).length;
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-3xl">
      <div className="card p-4 space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex-1"><div className="font-medium">Hive</div><p className="text-[12.5px] text-muted">On the next build, a lead agent splits the plan and several named agents build their parts side by side, messaging each other as they go.</p></div>
          <div className="flex gap-1 rounded-[var(--radius-control)] border border-line p-0.5" role="radiogroup" aria-label="Hive">
            {[false, true].map((v) => <button key={String(v)} role="radio" aria-checked={on === v} onClick={() => setOn(v)} className={`h-7 px-3 rounded text-[12px] ${on === v ? "bg-raised text-text" : "text-muted"}`}>{v ? "On" : "Off"}</button>)}
          </div>
        </div>
        {on && <>
          <div className="flex items-center gap-3">
            <span className="text-[13px] flex-1">Agent cap</span>
            <div className="flex items-center gap-1 rounded-[var(--radius-control)] border border-line">
              <button onClick={() => setCap(Math.max(2, cap - 1))} className="h-7 w-7 text-muted hover:text-text" aria-label="Fewer agents">−</button>
              <span className="w-6 text-center font-mono text-[13px]">{cap}</span>
              <button onClick={() => setCap(Math.min(4, cap + 1))} className="h-7 w-7 text-muted hover:text-text" aria-label="More agents">+</button>
            </div>
          </div>
          <label className="block"><span className="label">Shared goal (optional)</span>
            <input value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Customers can export exactly what they filtered" className="input mt-1" /></label>
          <label className="block"><span className="label">Acceptance criteria, one per line</span>
            <textarea value={criteria} onChange={(e) => setCriteria(e.target.value)} rows={3} placeholder={"The export button is visible on the invoices page\nOnly filtered rows are exported"} className="textarea mt-1" /></label>
        </>}
        {dirty && <button onClick={save} className="btn-primary">Save Hive settings</button>}
      </div>

      {(h?.criteria.length ?? 0) > 0 && (
        <div className="card p-4">
          <div className="flex items-center gap-2"><span className="label flex-1">Shared goal{h?.goal ? `: ${h.goal}` : ""}</span><span className="text-[12px] text-muted">{met} of {h!.criteria.length} met</span></div>
          <div className="mt-2 h-1.5 rounded-full bg-raised overflow-hidden"><div className="h-full bg-accent transition-all" style={{ width: `${(met / h!.criteria.length) * 100}%` }} /></div>
          <ul className="mt-3 space-y-1.5 text-[13px]">
            {h!.criteria.map((c, i) => (
              <li key={i} className="flex gap-2"><span className={c.met ? "text-ok" : c.met === false ? "text-danger" : "text-faint"}>{c.met ? "✓" : c.met === false ? "✕" : "○"}</span>
                <span className="flex-1">{c.text}{c.evidence && <span className="block text-[12px] text-muted">{c.evidence}</span>}</span></li>
            ))}
          </ul>
        </div>
      )}

      {current.length > 0 && (
        <div className="card p-4">
          <div className="label mb-2">Agents</div>
          <div className="grid sm:grid-cols-2 gap-2">
            {current.map((r) => {
              const live = r.status === "running" || r.status === "queued";
              const last = [...s.steps].reverse().find((x) => x.runId === r.id);
              return (
                <div key={r.id} className={`rounded-[var(--radius-control)] border p-2.5 ${live ? "border-accent/50 bg-accent/5" : "border-line"}`}>
                  <div className="flex items-center gap-1.5 text-[13px]"><span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-accent live-dot" : r.status === "failed" ? "bg-danger" : "bg-ok"}`} />
                    <span className="font-medium">{r.lane}</span><span className="ml-auto text-[11px] text-faint">{r.status === "queued" ? "Queued" : live ? "Working" : r.status === "done" ? "Done" : r.status}</span></div>
                  <div className="mt-1 text-[12px] text-muted line-clamp-2">{(r.brief ?? "").split("\n")[0]}</div>
                  {last && <div className="mt-1 text-[11.5px] text-faint truncate">{last.summary}</div>}
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="card p-4">
        <div className="label mb-2">Hive chat</div>
        {s.hiveChat.length ? (
          <ul className="space-y-2 text-[13px]">
            {s.hiveChat.map((m) => (
              <li key={m.id}><span className="font-medium">{m.fromName}</span><span className="text-faint"> → {m.toName ?? "everyone"}</span>
                <span className="text-faint text-[11px] ml-2" suppressHydrationWarning>{ago(m.createdAt)}</span>
                <div className="text-muted">{m.body}</div></li>
            ))}
          </ul>
        ) : <p className="text-[12.5px] text-muted">When the Hive is building, its agents talk here. Anything you say in the session reaches them too.</p>}
      </div>
    </div>
  );
}

/* ---------- right: tabs ---------- */

function PlanTab({ s, plan, active, act, pending }: { s: S; plan: S["plans"][number] | null; active: Run | null; act: (a: string, x?: Record<string, unknown>) => void; pending: string | null }) {
  const [variant, setVariant] = useState<number | null>(plan?.chosenVariant ?? (plan?.variants.length ? 0 : null));
  const [version, setVersion] = useState(0);
  const [view, setView] = useState<"brief" | "decisions">("brief");
  const decisions = useMemo(() => s.messages.flatMap((m) => (m.meta?.questions ?? []).map((q) => ({ q, a: m.meta?.answers?.[q.id] ?? null }))), [s.messages]);
  if (!plan) return <div className="p-6 text-muted">{active?.kind === "plan" ? "The planner is reading the codebase…" : "No plan yet."}</div>;
  const shown = s.plans[version] ?? plan;
  return (
    <div className="p-4 md:p-6 max-w-3xl">
      <div className="flex items-center gap-2 mb-3">
        <select value={version} onChange={(e) => setVersion(Number(e.target.value))} className="input h-7 w-auto text-[12px]">
          {s.plans.map((p, i) => <option key={p.id} value={i}>Plan v{p.version}{i === 0 ? " (latest)" : ""}</option>)}
        </select>
        {shown.approved && <span className="chip text-ok border-ok/30">Approved</span>}
        <span className="flex-1" />
        {!active && s.task.status === "planning" && <button className="btn-ghost h-7" onClick={() => act("replan")}>Regenerate</button>}
      </div>
      {shown.variants.length > 0 && (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-2 mb-4">
          {shown.variants.map((v, i) => (
            <button key={i} onClick={() => setVariant(i)} disabled={shown.approved}
              className={`text-left rounded-lg border p-3 ${variant === i || shown.chosenVariant === i ? "border-accent/60 bg-accent/8" : "border-line hover:border-line-strong"}`}>
              <div className="text-[13px] font-medium">Option {String.fromCharCode(65 + i)} · {v.title}</div>
              <p className="mt-1 text-[12px] text-muted leading-relaxed">{v.summary}</p>
            </button>
          ))}
        </div>
      )}
      <div className="flex gap-1 mb-3">
        {(["brief", "decisions"] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`h-7 px-2.5 rounded-md text-[12px] ${view === v ? "bg-raised text-text" : "text-muted hover:text-text"}`}>
            {v === "brief" ? "Brief" : `Decisions${decisions.length ? ` · ${decisions.length}` : ""}`}
          </button>
        ))}
      </div>
      {view === "decisions" ? <Decisions s={s} items={decisions} /> : <>
        {shown.brief && <Brief b={shown.brief} />}
        <div className="card p-4"><div className="label mb-1">Steps</div><Markdown text={shown.bodyMd} /></div>
      </>}
      {!shown.approved && version === 0 && !active && !s.task.labels.includes("plan") && (
        <div className="mt-4 flex items-center gap-2">
          <button className="btn-primary" disabled={!!pending} onClick={() => act("approve_plan", { variant })}>
            Approve{variant != null && shown.variants[variant] ? ` option ${String.fromCharCode(65 + variant)}` : ""} & build
          </button>
          <span className="text-[12px] text-faint">Or comment on the left to revise it.</span>
        </div>
      )}
    </div>
  );
}

function Decisions({ s, items }: { s: S; items: { q: NonNullable<NonNullable<Msg["meta"]>["questions"]>[number]; a: NonNullable<NonNullable<Msg["meta"]>["answers"]>[string] | null }[] }) {
  const approved = s.plans.filter((p) => p.approved);
  if (!items.length && !approved.length) return <div className="card p-4 text-[13px] text-muted">No decisions yet. Answers to the planner&apos;s questions and plan approvals are recorded here.</div>;
  return (
    <div className="card divide-y divide-line mb-4">
      {items.map(({ q, a }) => (
        <div key={q.id} className="px-4 py-3 flex gap-3">
          <span className="font-mono text-[11px] text-accent rounded bg-accent/10 px-1 h-5 leading-5 shrink-0">{q.tag ?? q.id.toUpperCase()}</span>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium">{q.title} <span className="ml-1 chip text-[10px]">{AREA_LABEL[q.area ?? "product"]}</span></div>
            {a ? <div className="text-[13px] mt-0.5">{a.letter && <span className="text-accent font-semibold mr-1">{a.letter}</span>}{a.value}
                <span className="text-[11px] text-faint"> · {a.byName} · {ago(a.at)}</span></div>
              : <div className="text-[12px] text-warn mt-0.5">Open</div>}
          </div>
        </div>
      ))}
      {approved.map((p) => (
        <div key={p.id} className="px-4 py-3 flex gap-3 text-[13px]">
          <span className="font-mono text-[11px] text-ok rounded bg-ok/10 px-1 h-5 leading-5 shrink-0">PLAN</span>
          <span>Approved plan v{p.version}{p.chosenVariant != null && p.variants[p.chosenVariant] ? `, option ${LETTERS[p.chosenVariant]} · ${p.variants[p.chosenVariant].title}` : ""}</span>
        </div>
      ))}
    </div>
  );
}

function Brief({ b }: { b: NonNullable<S["plans"][number]["brief"]> }) {
  return (
    <div className="card p-4 mb-4 space-y-4">
      {b.title && <h2 className="text-[17px] font-semibold">{b.title}</h2>}
      {b.context && <section><div className="label mb-1">Context</div><p className="text-[13px] leading-relaxed text-text/90">{b.context}</p></section>}
      {b.motivation && <section><div className="label mb-1">Why it matters</div><p className="text-[13px] leading-relaxed text-text/90">{b.motivation}</p></section>}
      {!!b.grounding?.length && (
        <section>
          <div className="label mb-1.5">Grounded in</div>
          <ul className="divide-y divide-line rounded-lg border border-line">
            {b.grounding.map((g) => (
              <li key={g.path} className="px-3 py-2 text-[12.5px]"><code className="font-mono text-accent">{g.path}</code><span className="block text-muted mt-0.5">{g.note}</span></li>
            ))}
          </ul>
        </section>
      )}
      {!!b.constraints?.length && (
        <section><div className="label mb-1">Must respect</div>
          <ul className="list-disc pl-5 text-[13px] text-text/90 space-y-0.5">{b.constraints.map((c) => <li key={c}>{c}</li>)}</ul>
        </section>
      )}
    </div>
  );
}

function PreviewTab({ s, act }: { s: S; act: (a: string) => void }) {
  const [w, setW] = useState<"100%" | "390px">("100%");
  const [k, setK] = useState(0);
  const url = s.task.previewUrl;
  if (!url && s.task.pausedSnapshotId) {
    return (
      <div className="p-6 space-y-3 max-w-md">
        <p className="text-muted">This sandbox was paused after 30 minutes idle, to save resources. Your work is saved in a snapshot.</p>
        <button className="btn-primary" onClick={() => act("restart_preview")}>Resume and start the preview</button>
      </div>
    );
  }
  if (!url) {
    return <div className="p-6 text-muted">{s.repo && !s.repo.hasPreview ? "This repository has no web preview. Changes are verified with its test command instead." : "The preview appears here once the builder has run."}</div>;
  }
  return (
    <div className="h-full flex flex-col">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2 border-b border-line">
        <span className="font-mono text-[12px] text-muted truncate flex-1 min-w-0 basis-40">{url}</span>
        <button className="btn-ghost h-7" onClick={() => setW(w === "100%" ? "390px" : "100%")}>{w === "100%" ? "Mobile" : "Desktop"}</button>
        <button className="btn-ghost h-7" onClick={() => setK((x) => x + 1)}>Reload</button>
        <button className="btn-ghost h-7" onClick={() => act("restart_preview")}>Restart</button>
        <a className="btn-secondary h-7" href={url} target="_blank" rel="noreferrer">Open</a>
      </div>
      <div className="flex-1 min-h-[420px] bg-[#e9e7e3] flex justify-center">
        <iframe key={k} src={url} style={{ width: w, maxWidth: "100%" }} className="h-full bg-white border-x border-line" title="Preview" />
      </div>
    </div>
  );
}

const SEV_TONE: Record<string, string> = { critical: "text-danger border-danger/40 bg-danger/10", high: "text-danger border-danger/30", medium: "text-warn border-warn/30", low: "text-muted border-line" };

function GateCard({ s, act, active }: { s: S; act: (a: string, extra?: Record<string, unknown>) => void; active: boolean }) {
  const g = s.gate;
  const r = g.review;
  return (
    <div className="card p-4">
      <div className="flex items-center gap-2 flex-wrap">
        <div className="label flex-1">Review agent{g.rule?.skill ? ` · /${g.rule.skill}` : ""}</div>
        {g.rule && g.applies && <span className={`chip ${g.locked ? "text-warn border-warn/30" : "text-ok border-ok/30"}`}>{g.locked ? "🔒 Merge locked" : "✓ Passing"}</span>}
        {g.rule && !g.applies && <span className="chip">Not required for your role</span>}
        {!g.rule && <span className="chip">No merge rule</span>}
        {!active && s.task.status !== "planning" && <button className="btn-ghost h-7" onClick={() => act("rereview")}>Run review again</button>}
      </div>
      {g.reason && g.applies && <p className="mt-2 text-[13px] text-warn">{g.reason}</p>}
      {g.rule && <p className="mt-1 text-[12px] text-faint">Blocks on {g.rule.block.join(", ") || "nothing"}{g.rule.freshPerBuild ? " · needs a fresh review after every build" : ""} · applies to {[g.rule.roles.join(", "), g.rule.people?.length ? `${g.rule.people.length} named ${g.rule.people.length === 1 ? "person" : "people"}` : ""].filter(Boolean).join(" and ") || "nobody"}.</p>}
      {r ? (
        <ul className="mt-3 space-y-1.5">
          {r.findings.map((f, i) => (
            <li key={i} className="flex gap-2 text-[13px]">
              <span className={`chip text-[10px] uppercase shrink-0 ${SEV_TONE[f.severity]}`}>{f.severity}</span>
              <span className="min-w-0">{f.title}{f.file && <code className="ml-1.5 font-mono text-[11px] text-faint">{f.file}</code>}
                {f.detail && <span className="block text-[12px] text-muted">{f.detail}</span>}</span>
            </li>
          ))}
          {!r.findings.length && <li className="text-[13px] text-ok">No findings.</li>}
          <li className="text-[11px] text-faint pt-1">Reviewed {ago(r.createdAt)}{r.stale ? " · older build" : ""}</li>
        </ul>
      ) : null}
      {r && !r.stale && <FollowUp s={s} act={act} active={active} />}
      {!r && <p className="mt-2 text-[13px] text-muted">The review agent grades every finding critical, high, medium or low after each build.</p>}
    </div>
  );
}

/** Send the review's actionable findings back to the builder, after editing the message if needed. */
function FollowUp({ s, act, active }: { s: S; act: (a: string, extra?: Record<string, unknown>) => void; active: boolean }) {
  const r = s.gate.review!;
  const items = r.findings.filter((f) => f.severity !== "low");
  const sent = s.messages.find((m) => (m.meta as { reviewFollowUp?: { reviewId: string; auto: boolean } } | null)?.reviewFollowUp?.reviewId === r.id);
  const draft = items.length ? `The review agent found ${items.length} thing${items.length === 1 ? "" : "s"} to fix before this can merge:\n`
    + items.map((f) => `- [${f.severity}] ${f.title}${f.file ? ` (${f.file})` : ""}${f.detail ? `: ${f.detail}` : ""}`).join("\n")
    + "\n\nFix these, keep the existing tests passing, and add a test where one is missing." : "";
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(draft);
  if (!items.length || s.task.status === "done" || s.task.status === "cancelled") return null;
  if (sent) return <p className="mt-3 text-[12px] text-muted">{(sent.meta as { reviewFollowUp: { auto: boolean } }).reviewFollowUp.auto ? "Sent to the builder automatically." : `Sent to the builder by ${sent.userName ?? "a teammate"}.`}</p>;
  return (
    <div className="mt-3 border-t border-line pt-3">
      {!open ? (
        <button className="btn-secondary h-8" disabled={active} onClick={() => setOpen(true)}>Send {items.length} finding{items.length === 1 ? "" : "s"} to the builder</button>
      ) : (
        <div className="space-y-2">
          <label htmlFor="follow-up" className="label">Message to the builder</label>
          <textarea id="follow-up" value={v} onChange={(e) => setV(e.target.value)} rows={6} className="input font-mono text-[12px] w-full" />
          <div className="flex gap-2">
            <button className="btn-primary h-8" disabled={active || v.trim().length < 3} onClick={() => act("follow_up", { reviewId: r.id, body: v })}>Send and rebuild</button>
            <button className="btn-ghost h-8" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ReviewTab({ s, act, active }: { s: S; act: (a: string) => void; active: boolean }) {
  const [d, setD] = useState<{ diff: string; stat: string } | null>(null);
  const doneRuns = s.runs.filter((r) => r.status === "done").length;
  useEffect(() => { fetch(`/api/tasks/${s.task.id}/diff`).then((r) => r.json()).then(setD).catch(() => setD({ diff: "", stat: "" })); }, [s.task.id, doneRuns]);
  const t = s.task;
  const score = t.readinessScore;
  const tone = score == null ? "var(--faint)" : score >= 80 ? "var(--ok)" : score >= 50 ? "var(--warn)" : "var(--danger)";
  return (
    <div className="p-4 md:p-6 space-y-4 max-w-4xl">
      <div className="grid sm:grid-cols-3 gap-3">
        <div className="card p-4">
          <div className="label">Merge readiness</div>
          <div className="mt-1 text-3xl font-semibold" style={{ color: tone }}>{score ?? "—"}<span className="text-[14px] text-faint">/100</span></div>
        </div>
        <div className="card p-4">
          <div className="label">Pull request</div>
          <div className="mt-1 text-[13px]">
            {t.prUrl ? <a className="text-accent" href={t.prUrl} target="_blank" rel="noreferrer">#{t.prNumber} · {t.prState}</a> : "Not opened yet"}
            {t.revertPrUrl && <div><a className="text-warn" href={t.revertPrUrl} target="_blank" rel="noreferrer">Revert PR</a></div>}
          </div>
          {t.branch && <div className="mt-1 font-mono text-[11px] text-faint truncate">{t.branch}</div>}
        </div>
        <div className="card p-4">
          <div className="label">Guardrails</div>
          <p className="mt-1 text-[12px] text-muted leading-relaxed">Only approvers can merge{s.gate.rule ? ", and only once the review agent passes" : ""}. {s.repo?.provider === "gitlab" ? "GitLab" : s.repo?.provider === "bitbucket" ? "Bitbucket" : "GitHub"} branch rules, reviews and CI still apply.</p>
        </div>
      </div>
      <GateCard s={s} act={act} active={active} />
      {t.reviewNotes && <div className="card p-4"><div className="label mb-2">Reviewer summary</div><Markdown text={t.reviewNotes} /></div>}
      <div className="card">
        <div className="flex items-center justify-between px-4 h-10 border-b border-line">
          <div className="label">Diff</div>
          {d?.diff && <a className="text-[12px] text-accent" href={`/api/tasks/${t.id}/diff?download=1`}>Download .patch</a>}
        </div>
        {d === null ? <div className="p-4 text-faint text-[13px]">Loading…</div>
          : d.diff ? <DiffView diff={d.diff} /> : <div className="p-4 text-faint text-[13px]">No changes yet.</div>}
      </div>
    </div>
  );
}

function DiffView({ diff }: { diff: string }) {
  return (
    <pre className="text-[12px] font-mono overflow-x-auto scroll-thin p-0 leading-[1.55]">
      {diff.split("\n").map((l, i) => {
        const c = l.startsWith("+++") || l.startsWith("---") || l.startsWith("diff ") ? "text-text font-semibold bg-raised"
          : l.startsWith("+") ? "text-ok bg-ok/8" : l.startsWith("-") ? "text-danger bg-danger/8" : l.startsWith("@@") ? "text-accent/80" : "text-muted";
        return <div key={i} className={`px-4 whitespace-pre ${c}`}>{l || " "}</div>;
      })}
    </pre>
  );
}

const artifactUrl = (p: string) => (p.startsWith("http") ? p : `/api/artifacts/${p}`);

function Proof({ s }: { s: S }) {
  const shots = s.artifacts.filter((a) => a.kind === "screenshot");
  const videos = s.artifacts.filter((a) => a.kind === "video");
  const flows = s.artifacts.filter((a) => a.kind === "flow");
  const pages = s.artifacts.filter((a) => a.kind === "page");
  if (!shots.length && !videos.length && !flows.length && !pages.length) return <div className="p-6 text-muted">After each build, QA captures screenshots and a walkthrough recording of the preview, and the builder charts the logic it changed. They land here.</div>;
  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl">
      {pages.length > 0 && (
        <section>
          <div className="label mb-2">Pages</div>
          <div className="space-y-3">
            {pages.map((p) => (
              <figure key={p.id} className="card overflow-hidden">
                <div className="px-3 py-2 border-b border-line flex items-center gap-3 text-[13px]">
                  <span className="font-medium flex-1 truncate">{p.label}</span>
                  <span className="text-[12px] text-faint">{ago(p.createdAt)}</span>
                  <a href={`/api/pages/${p.id}`} target="_blank" rel="noreferrer" className="text-[12px] text-accent">Open</a>
                </div>
                {/* Sandboxed: the page can't run scripts or reach Plexus's cookies. */}
                <iframe title={p.label} sandbox="" srcDoc={p.body ?? ""} className="w-full h-[480px] bg-white" />
              </figure>
            ))}
          </div>
        </section>
      )}
      {videos[0] && (
        <section>
          <div className="label mb-2">Recording</div>
          <figure className="card overflow-hidden">
{videos[0].path.endsWith(".gif")
              /* eslint-disable-next-line @next/next/no-img-element */
              ? <img src={artifactUrl(videos[0].path)} alt="Walkthrough of the preview" className="w-full bg-white" />
              : <video src={artifactUrl(videos[0].path)} poster={shots.find((x) => x.label === "Desktop") ? artifactUrl(shots.find((x) => x.label === "Desktop")!.path) : undefined} controls muted playsInline preload="metadata" className="w-full bg-black" />}
            <figcaption className="px-3 py-2 text-[12px] text-muted">{videos[0].label} · {ago(videos[0].createdAt)}</figcaption>
          </figure>
        </section>
      )}
      {flows.length > 0 && (
        <section>
          <div className="label mb-2">Logic that changed</div>
          <div className="space-y-3">
            {flows.map((f) => (
              <figure key={f.id} className="card overflow-hidden">
                <div className="px-3 py-2 border-b border-line text-[13px] font-medium">{f.label}</div>
                <div className="p-3 bg-[#0b0b0b] overflow-x-auto"><MermaidChart source={f.body ?? ""} /></div>
                {f.note && <figcaption className="px-3 py-2 text-[12px] text-muted border-t border-line"><span className="text-text">Proof:</span> {f.note}</figcaption>}
              </figure>
            ))}
          </div>
        </section>
      )}
      {shots.length > 0 && (
        <section>
          <div className="label mb-2">Screenshots</div>
          <div className="grid sm:grid-cols-2 gap-4">
            {shots.map((a) => (
              <figure key={a.id} className="card overflow-hidden">
                <a href={artifactUrl(a.path)} target="_blank" rel="noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={artifactUrl(a.path)} alt={`${a.label} screenshot`} className="w-full bg-white" />
                </a>
                <figcaption className="px-3 py-2 text-[12px] text-muted">{a.label} · {ago(a.createdAt)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function EnvTab({ s, act }: { s: S; act: (a: string) => void }) {
  const r = s.repo;
  if (!r) return <div className="p-6 text-muted">No repository connected.</div>;
  const steps = [["Survey", ["surveying", "verifying", "ready"].includes(r.setupStatus)], ["Build", ["verifying", "ready"].includes(r.setupStatus)], ["Verify", r.setupStatus === "ready"], ["Ready", r.setupStatus === "ready"]] as const;
  return (
    <div className="p-4 md:p-6 max-w-4xl space-y-4">
      <div className="card p-4">
        <div className="flex items-center gap-3 flex-wrap">
          {steps.map(([label, done], i) => (
            <div key={label} className="flex items-center gap-2">
              <span className={`grid place-items-center h-5 w-5 rounded-full text-[11px] ${done ? "bg-ok/20 text-ok" : "bg-raised text-faint"}`}>{done ? "✓" : i + 1}</span>
              <span className={`text-[13px] ${done ? "" : "text-faint"}`}>{label}</span>
              {i < 3 && <span className="w-6 h-px bg-line-strong" />}
            </div>
          ))}
          {r.setupStatus === "failed" && <span className="chip text-danger border-danger/30">Verification failed</span>}
        </div>
      </div>
      {r.snapshotStatus !== "none" && (
        <div className="card p-4 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-52">
            <div className="label">Base snapshot</div>
            <p className="text-[13px] mt-1">{r.snapshotStatus === "ready" ? (r.snapshotStale ? "Out of date: the setup command changed. Rebuild it." : `Ready${r.snapshotAt ? `, built ${ago(r.snapshotAt)}` : ""}. New task sandboxes start from it with setup already done.`)
              : r.snapshotStatus === "building" ? "Building: cloning the repo and running setup once, so every task can skip it." : "The last build failed. See the run on the left."}</p>
          </div>
          <button className="btn-secondary h-8" onClick={() => act("rebuild_snapshot")}>Rebuild snapshot</button>
        </div>
      )}
      <div className="grid md:grid-cols-3 gap-3">
        {[["Setup", r.setupScript], ["Test", r.testCommand || "—"], ["Preview", r.hasPreview ? r.devCommand : "No web preview"]].map(([k, v]) => (
          <div key={k} className="card p-3"><div className="label">{k}</div><code className="mt-1 block font-mono text-[12px] break-words">{v}</code></div>
        ))}
      </div>
      {r.verification.length > 0 && (
        <div className="card p-4">
          <div className="label mb-2">Verification · {r.verification.filter((c) => c.ok).length}/{r.verification.length} passed</div>
          <ul className="space-y-1.5">
            {r.verification.map((c, i) => (
              <li key={i} className="flex gap-2 text-[13px]"><span style={{ color: c.ok ? "var(--ok)" : "var(--danger)" }}>{c.ok ? "✓" : "✕"}</span>
                <span>{c.name}{c.detail && <span className="text-faint"> · {c.detail}</span>}</span></li>
            ))}
          </ul>
        </div>
      )}
      <div className="card p-4">
        <div className="label mb-1">Findings</div>
        {r.setupBrief ? <Markdown text={r.setupBrief} /> : <p className="text-muted text-[13px]">The setup agent writes its brief here: what the app is, how it runs, its main flow, and anything risky.</p>}
      </div>
    </div>
  );
}

const prWord = (s: S) => (s.repo?.provider === "gitlab" ? "MR" : "PR");

/** Keep a good Ask answer in product memory, so support and agents reuse it. */
function SaveToMemory({ slug, messageId }: { slug: string; messageId: string }) {
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  return (
    <button disabled={state !== "idle"} onClick={async () => { setState("saving"); await saveAskToMemory(slug, messageId); setState("saved"); }}
      className="btn-ghost h-7 text-[12px] border border-line">{state === "saved" ? "Saved to memory" : state === "saving" ? "Saving…" : "Save to memory"}</button>
  );
}
