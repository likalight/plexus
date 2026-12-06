/** Static product panels for the landing page, drawn from Plexus's real screens. */

const card = "rounded-[14px] border border-white/10 bg-[#080a09]/90 backdrop-blur-md shadow-[0_30px_80px_-30px_rgba(8,10,9,0.9)]";

export function BoardPanel() {
  const cols = [
    { name: "Planning", c: "#f5b84b", items: ["Multi-currency totals", "Empty state for reports"] },
    { name: "In progress", c: "#d5f5a3", items: ["CSV export on invoices"] },
    { name: "In review", c: "#a78bfa", items: ["Onboarding copy pass"] },
  ];
  return (
    <div className={`${card} p-3 w-[300px]`}>
      <div className="text-[12px] text-faint px-1 pb-2">Tasks</div>
      <div className="grid grid-cols-3 gap-2">
        {cols.map((col) => (
          <div key={col.name} className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] text-muted px-0.5"><span className="h-1.5 w-1.5 rounded-full" style={{ background: col.c }} />{col.name}</div>
            {col.items.map((t) => <div key={t} className="rounded-md border border-white/8 bg-white/[0.03] p-2 text-[10.5px] leading-snug">{t}</div>)}
          </div>
        ))}
      </div>
    </div>
  );
}

export function ReviewPanel() {
  const checks = ["Type check", "Unit tests", "Lint", "Matches the plan"];
  return (
    <div className={`${card} p-4 w-[260px]`}>
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium">CSV export on invoices</span>
        <span className="rounded-md bg-accent/15 text-accent text-[10.5px] px-1.5 py-0.5">Ready</span>
      </div>
      <div className="mt-3 flex items-end gap-1"><span className="text-[34px] leading-none font-medium text-accent">86</span><span className="text-faint text-[12px] pb-1">/100 readiness</span></div>
      <ul className="mt-3 space-y-1.5">
        {checks.map((c) => <li key={c} className="flex items-center gap-2 text-[12px] text-muted"><span className="text-accent">✓</span>{c}</li>)}
      </ul>
      <div className="mt-3 rounded-md bg-accent text-accent-ink text-center text-[12px] font-medium py-1.5">Approve and merge</div>
    </div>
  );
}

export function PlanPanel() {
  return (
    <div className={`${card} p-5`}>
      <div className="text-[12px] text-faint">Plan v2 for “CSV export on invoices”</div>
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        <div className="rounded-lg border border-accent/50 bg-accent/[0.07] p-3">
          <div className="text-[13px] font-medium">Option A, minimal</div>
          <p className="mt-1 text-[12px] text-muted leading-relaxed">One button in the toolbar. Exports the filtered rows with toCsv().</p>
        </div>
        <div className="rounded-lg border border-white/10 p-3">
          <div className="text-[13px] font-medium">Option B, menu</div>
          <p className="mt-1 text-[12px] text-muted leading-relaxed">An Export menu with CSV and PDF. Adds a PDF dependency.</p>
        </div>
      </div>
      <ol className="mt-4 space-y-1.5 text-[12.5px] text-muted list-decimal pl-4">
        <li>Add ExportButton next to the filters in app/invoices/page.tsx</li>
        <li>Pass the current filter state to the existing toCsv() helper</li>
        <li>Include customer name and due date columns</li>
      </ol>
      <div className="mt-4 flex gap-2">
        <span className="rounded-md bg-accent text-accent-ink text-[12px] font-medium px-2.5 py-1.5">Approve option A</span>
        <span className="rounded-md border border-white/10 text-[12px] px-2.5 py-1.5 text-muted">Comment</span>
      </div>
    </div>
  );
}

export function SteerPanel() {
  const rows = [
    ["step", "Edited app/invoices/export-button.tsx"],
    ["person", "Arun: keep the button secondary, primary is for New invoice"],
    ["step", "Picked up 1 message from the team"],
    ["step", "Edited components/toolbar.tsx"],
    ["step", "npm test: 42 passed"],
  ];
  return (
    <div className={`${card} p-5`}>
      <div className="flex items-center justify-between text-[12px] text-faint">
        <span>Builder, working</span>
        <span className="flex items-center gap-1.5"><span className="h-1.5 w-1.5 rounded-full bg-accent live-dot" />2 watching</span>
      </div>
      <ul className="mt-3 space-y-2">
        {rows.map(([k, t], i) => k === "person"
          ? <li key={i} className="rounded-lg bg-white/[0.05] border border-white/10 px-3 py-2 text-[12.5px]">{t}</li>
          : <li key={i} className="flex items-center gap-2.5 text-[12.5px] text-muted"><span className="h-1.5 w-1.5 rounded-full bg-[#3a413a]" />{t}</li>)}
      </ul>
      <div className="mt-4 rounded-lg border border-white/10 overflow-hidden">
        <div className="px-3 py-1.5 text-[11px] text-faint border-b border-white/10">Preview</div>
        <div className="bg-[#eef1e9] p-3 text-black">
          <div className="flex items-center justify-between"><span className="text-[12px] font-semibold">Invoices</span>
            <span className="flex gap-1.5"><span className="rounded border border-black/20 px-1.5 text-[10px]">Export CSV</span><span className="rounded bg-black text-white px-1.5 text-[10px]">New invoice</span></span></div>
          <div className="mt-2 space-y-1">{[0, 1, 2].map((i) => <div key={i} className="h-2 rounded bg-black/10" style={{ width: `${90 - i * 12}%` }} />)}</div>
        </div>
      </div>
    </div>
  );
}

export function SetupPanel() {
  const checks = [
    ["Fresh checkout is clean", true], ["Setup command exits 0", true], ["Tests pass (810)", true], ["Preview answers on port 3000", true],
  ] as const;
  return (
    <div className={`${card} p-5`}>
      <div className="flex items-center gap-2 text-[12px]">
        {["Survey", "Build", "Verify", "Ready"].map((s, i) => (
          <span key={s} className="flex items-center gap-2">
            <span className="grid place-items-center h-4 w-4 rounded-full bg-accent/20 text-accent text-[9px]">✓</span>
            <span className="text-muted">{s}</span>{i < 3 && <span className="w-4 h-px bg-white/15" />}
          </span>
        ))}
      </div>
      <ul className="mt-4 space-y-1.5">
        {checks.map(([c]) => <li key={c} className="flex items-center gap-2 text-[12.5px] text-muted"><span className="text-accent">✓</span>{c}</li>)}
      </ul>
      <div className="mt-4 rounded-lg bg-white/[0.04] border border-white/10 p-3 text-[12px] text-muted leading-relaxed">
        <span className="text-text">What the app is:</span> a Next.js invoicing app with Postgres. Main flow: sign in, create an invoice, export.
      </div>
    </div>
  );
}

export function MergePanel() {
  return (
    <div className={`${card} p-5`}>
      <div className="text-[12px] text-faint">Pull request #128</div>
      <div className="mt-1 text-[14px] font-medium">CSV export on invoices</div>
      <div className="mt-4 space-y-2 text-[12.5px]">
        {[["Mei", "Builder", "Opened the pull request"], ["Agent", "Reviewer", "Readiness 86/100"], ["Arun", "Approver", "Approved and merged"]].map(([w, r, a]) => (
          <div key={w} className="flex items-center gap-3">
            <span className="grid place-items-center h-6 w-6 rounded-full bg-white/10 text-[11px]">{w[0]}</span>
            <span className="w-14">{w}</span><span className="text-faint w-16">{r}</span><span className="text-muted">{a}</span>
          </div>
        ))}
      </div>
      <div className="mt-4 flex gap-2 text-[12px]">
        <span className="rounded-md bg-accent/15 text-accent px-2 py-1">Merged</span>
        <span className="rounded-md border border-white/10 px-2 py-1 text-muted">Revert</span>
      </div>
    </div>
  );
}

export function QuestionsPanel() {
  const tabs = [["Product", 0, true], ["Design", 1, false], ["Engineering", 1, false]] as const;
  return (
    <div className={`${card} p-5`}>
      <div className="text-[12px] text-faint">Before I write the plan, a few quick questions</div>
      <div className="mt-3 flex gap-1.5">
        {tabs.map(([t, n, on]) => (
          <span key={t} className={`rounded-md border px-2 py-1 text-[11.5px] ${on ? "border-accent/50 bg-accent/10" : "border-white/10 text-muted"}`}>
            {t}{on && " · you"}{n > 0 && <span className="ml-1 text-accent">{n}</span>}
          </span>
        ))}
      </div>
      <div className="mt-4 text-[13px] font-medium"><span className="mr-1.5 rounded bg-accent/10 px-1 font-mono text-[10.5px] text-accent">Q1</span>Who is the export for?</div>
      <div className="mt-2 space-y-1.5">
        {[["A", "Finance, for month-end", true], ["B", "Customers, from their portal", false]].map(([l, t, on]) => (
          <div key={String(l)} className={`flex items-center gap-2.5 rounded-lg border px-3 py-2 text-[12.5px] ${on ? "border-accent/50 bg-accent/[0.07]" : "border-white/10 text-muted"}`}>
            <span className={`grid place-items-center h-5 w-5 rounded text-[10.5px] font-semibold ${on ? "bg-accent text-accent-ink" : "bg-white/10"}`}>{l}</span>{t}
          </div>
        ))}
      </div>
      <div className="mt-3 flex justify-end">
        <span className="rounded-lg bg-white/[0.05] border border-white/10 px-3 py-1.5 text-[12px]">Mei: Q2: B</span>
      </div>
      <div className="mt-2 text-[11px] text-faint">Answered by Arun · Q2 answered by Mei from the chat</div>
    </div>
  );
}

export function ProofPanel() {
  return (
    <div className={`${card} p-5`}>
      <div className="text-[12px] text-faint">Proof</div>
      <div className="mt-3 rounded-lg overflow-hidden border border-white/10">
        <div className="relative bg-[#eef1e9] p-3 text-black">
          <div className="flex items-center justify-between"><span className="text-[12px] font-semibold">Invoices</span><span className="rounded border border-black/20 px-1.5 text-[10px]">Export CSV</span></div>
          <div className="mt-2 space-y-1">{[0, 1, 2].map((i) => <div key={i} className="h-2 rounded bg-black/10" style={{ width: `${88 - i * 14}%` }} />)}</div>
          <span className="absolute inset-0 grid place-items-center"><span className="grid place-items-center h-9 w-9 rounded-full bg-black/70 text-white text-[12px]">▶</span></span>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-faint border-t border-white/10"><span className="h-1 flex-1 rounded bg-white/10"><span className="block h-1 w-1/3 rounded bg-accent" /></span>0:03 / 0:09</div>
      </div>
      <div className="mt-4 text-[12px] text-faint">Logic that changed</div>
      <svg viewBox="0 0 300 92" className="mt-2 w-full" aria-label="Flow chart of the export logic">
        {[[10, "Click Export"], [110, "Apply filters"], [210, "toCsv(rows)"]].map(([x, t], i) => (
          <g key={String(t)}>
            <rect x={Number(x)} y="8" width="80" height="28" rx="6" fill={i === 1 ? "#1f2a14" : "#101310"} stroke={i === 1 ? "#d5f5a3" : "#2c322c"} />
            <text x={Number(x) + 40} y="26" textAnchor="middle" fontSize="10" fill="#eef1e9">{t}</text>
            {i < 2 && <path d={`M${Number(x) + 80} 22h20`} stroke="#6f766d" />}
          </g>
        ))}
        <rect x="110" y="56" width="80" height="28" rx="6" fill="#1f2a14" stroke="#d5f5a3" />
        <text x="150" y="74" textAnchor="middle" fontSize="10" fill="#e8fbc9">Download file</text>
        <path d="M250 36v34h-60" stroke="#6f766d" fill="none" />
      </svg>
      <div className="mt-2 text-[11.5px] text-muted"><span className="text-text">Proof:</span> export.test.ts covers filtered and empty lists.</div>
    </div>
  );
}

export function GatePanel() {
  return (
    <div className={`${card} p-5`}>
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-faint">Review agent</span>
        <span className="rounded-md border border-[#f5b84b]/40 text-[#f5b84b] text-[11px] px-1.5 py-0.5">🔒 Merge locked</span>
      </div>
      <ul className="mt-3 space-y-2 text-[12.5px]">
        {[["High", "#f87171", "Export ignores the date filter"], ["Medium", "#f5b84b", "No test for an empty list"], ["Low", "#969d94", "Button label is lowercase"]].map(([s, c, t]) => (
          <li key={t} className="flex items-center gap-2.5">
            <span className="w-14 rounded border px-1 text-center text-[10px] uppercase" style={{ color: c, borderColor: `${c}66` }}>{s}</span>
            <span className="text-muted">{t}</span>
          </li>
        ))}
      </ul>
      <div className="mt-4 rounded-lg bg-white/[0.04] border border-white/10 p-3 text-[12px] text-muted leading-relaxed">
        Rule: approvers can merge once there are no <span className="text-text">critical</span> or <span className="text-text">high</span> findings on the latest build.
      </div>
      <div className="mt-3 flex gap-2 text-[12px]">
        <span className="rounded-md border border-white/10 px-2.5 py-1.5 text-muted">Run review again</span>
        <span className="rounded-md bg-accent/30 text-accent-ink/70 px-2.5 py-1.5">Approve & merge</span>
      </div>
    </div>
  );
}

export function AutomationsPanel() {
  const rows = [
    ["Weekly dependency check", "Mondays at 9am", "Plans for review", true],
    ["Changelog after merge", "When a pull request is merged", "Plans and builds", true],
    ["Triage new issues", "When a Linear issue is created", "Plans for review", false],
  ] as const;
  return (
    <div className={`${card} p-5`}>
      <div className="text-[12px] text-faint">Automations</div>
      <ul className="mt-3 divide-y divide-white/10">
        {rows.map(([n, w, m, on]) => (
          <li key={n} className="flex items-start gap-3 py-2.5">
            <span className={`mt-1.5 h-1.5 w-1.5 rounded-full ${on ? "bg-accent" : "bg-white/20"}`} />
            <span className="flex-1">
              <span className="block text-[13px]">{n}</span>
              <span className="block text-[11.5px] text-muted">{w} · {m}</span>
            </span>
            <span className="rounded-md border border-white/10 px-2 py-0.5 text-[11px] text-muted">{on ? "Run now" : "Paused"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
