/** Small shared display pieces. */
export const STATUS: Record<string, { label: string; color: string }> = {
  planning: { label: "Planning", color: "var(--warn)" },
  in_progress: { label: "In progress", color: "var(--accent)" },
  in_review: { label: "In review", color: "#a78bfa" },
  done: { label: "Done", color: "var(--ok)" },
  cancelled: { label: "Closed", color: "var(--faint)" },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, color: "var(--muted)" };
  return (
    <span className="chip" style={{ color: s.color, borderColor: `color-mix(in oklab, ${s.color} 35%, transparent)` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />{s.label}
    </span>
  );
}

export function Priority({ p }: { p: string }) {
  const c = p === "high" ? "var(--danger)" : p === "low" ? "var(--faint)" : "var(--muted)";
  const bars = p === "high" ? 3 : p === "medium" ? 2 : 1;
  return (
    <span className="inline-flex items-end gap-[2px] h-3" title={`${p} priority`}>
      {[1, 2, 3].map((i) => <span key={i} className="w-[3px] rounded-sm" style={{ height: 4 + i * 3, background: i <= bars ? c : "var(--line-strong)" }} />)}
    </span>
  );
}

export function ago(d: Date | string) {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function PageHeader({ title, sub, children }: { title: string; sub?: string; children?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-10 bg-bg/90 backdrop-blur border-b border-line pr-4 pl-14 md:px-6 h-14 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[15px] font-semibold truncate">{title}</h1>
        {sub && <p className="text-[12px] text-faint truncate">{sub}</p>}
      </div>
      <div className="flex items-center gap-2">{children}</div>
    </header>
  );
}

export function Empty({ title, body, children }: { title: string; body: string; children?: React.ReactNode }) {
  return (
    <div className="card border-dashed p-10 text-center">
      <div className="font-medium">{title}</div>
      <p className="mt-1 text-muted text-[13px]">{body}</p>
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
