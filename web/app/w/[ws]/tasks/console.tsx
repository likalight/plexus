"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StatusPill, ago } from "@/components/ui";
import { TaskView } from "../t/[n]/task-view";
import { ViewSwitch, type TaskRow } from "./board";

type Open = Parameters<typeof TaskView>[0]["initial"] | null;

/** Console: every task on the left, the selected task's live session and details on the right. */
export function Console({ ws, tasks, me, open }: { ws: string; tasks: TaskRow[]; me: string; open: Open }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [showDone, setShowDone] = useState(false);
  useEffect(() => { const i = setInterval(() => router.refresh(), 8000); return () => clearInterval(i); }, [router]);
  const match = (x: TaskRow) => !q || `${x.key} ${x.title}`.toLowerCase().includes(q.toLowerCase());
  const active = tasks.filter((x) => !["done", "cancelled"].includes(x.status) && match(x));
  const done = tasks.filter((x) => ["done", "cancelled"].includes(x.status) && match(x));
  const row = (x: TaskRow) => {
    const on = open?.task.id === x.id;
    return (
      <Link key={x.id} href={`?view=console&t=${x.number}`} scroll={false}
        className={`block px-3 py-2 border-l-2 ${on ? "border-accent bg-raised" : "border-transparent hover:bg-raised/50"}`}>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-faint">{x.key}</span>
          {x.running && <span className="h-1.5 w-1.5 rounded-full bg-accent live-dot" title={`${x.running} running`} />}
          <span className="flex-1" />
          <span className="text-[11px] text-faint">{ago(x.updatedAt)}</span>
        </div>
        <div className="text-[13px] truncate mt-0.5">{x.title}</div>
        <div className="mt-1"><StatusPill status={x.status} /></div>
      </Link>
    );
  };
  return (
    <div className="flex flex-col h-dvh">
      <div className="border-b border-line pr-4 pl-14 md:px-6 h-12 flex items-center gap-3 shrink-0">
        <h1 className="font-semibold">Tasks</h1>
        <span className="flex-1" />
        <ViewSwitch view="console" />
        <Link href={`/w/${ws}/tasks?new=1`} className="btn-primary h-8">New task</Link>
      </div>
      <div className="flex-1 min-h-0 grid md:grid-cols-[280px_1fr]">
        <aside className={`${open ? "hidden md:flex" : "flex"} flex-col min-h-0 border-r border-line`}>
          <div className="p-2 border-b border-line"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter" className="input h-8" /></div>
          <div className="flex-1 min-h-0 overflow-y-auto scroll-thin">
            {active.map(row)}
            {!active.length && <div className="p-4 text-[12px] text-faint">No active tasks.</div>}
            <button onClick={() => setShowDone((s) => !s)} className="w-full text-left px-3 py-2 label border-t border-line">{showDone ? "▾" : "▸"} Done · {done.length}</button>
            {showDone && done.map(row)}
          </div>
        </aside>
        <section className={`${open ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-col`}>
          {open && <Link href="?view=console" className="md:hidden px-4 py-2 text-[12px] text-muted border-b border-line">← All tasks</Link>}
          {open ? <TaskView key={open.task.id} initial={open} me={me} embedded />
            : <div className="m-auto text-center text-muted text-[13px] max-w-xs">Pick a task to watch its agents work, steer them, and review the result without leaving the list.</div>}
        </section>
      </div>
    </div>
  );
}
