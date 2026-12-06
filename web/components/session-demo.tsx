"use client";
import { useEffect, useState } from "react";

/**
 * The hero: one agent session that two people steer. Plays once on load;
 * with reduced motion it shows the finished session straight away.
 */
type Line =
  | { kind: "person"; who: string; role: string; tone: "a" | "b"; text: string }
  | { kind: "step"; text: string; ok?: boolean }
  | { kind: "done"; text: string };

const SCRIPT: Line[] = [
  { kind: "person", who: "Mei", role: "Product", tone: "a", text: "Add an Export button to Invoices. Only the rows that match the current filters." },
  { kind: "step", text: "Read app/invoices/page.tsx" },
  { kind: "step", text: "Read components/filters.tsx" },
  { kind: "step", text: "Plan ready with 2 options" },
  { kind: "person", who: "Arun", role: "Engineer", tone: "b", text: "Reuse toCsv() from lib/csv.ts, we already test it." },
  { kind: "step", text: "Picked up 1 message from the team" },
  { kind: "step", text: "Edited app/invoices/export-button.tsx" },
  { kind: "step", text: "npm test: 42 passed", ok: true },
  { kind: "done", text: "Preview is live. Readiness 86 out of 100." },
];

export function SessionDemo() {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setN(SCRIPT.length); return; }
    let i = 0;
    const tick = () => {
      i += 1; setN(i);
      if (i < SCRIPT.length) t = setTimeout(tick, SCRIPT[i - 1].kind === "person" ? 1400 : 650);
    };
    let t = setTimeout(tick, 500);
    return () => clearTimeout(t);
  }, []);

  return (
    <div className="relative rounded-[18px] border border-white/10 bg-[#080a09]/95 backdrop-blur-md p-4 sm:p-5 shadow-[0_40px_100px_-30px_rgba(8,10,9,0.95)]">
      <div className="flex items-center gap-3 pb-4 border-b border-[#222]">
        <span className="h-2.5 w-2.5 rounded-full bg-accent" />
        <span className="text-[14px] font-medium">Add CSV export to invoices</span>
        <span className="ml-auto flex -space-x-1.5" aria-label="Mei and Arun are in this session">
          <Avatar l="M" tone="a" /><Avatar l="A" tone="b" />
        </span>
      </div>
      <ol className="pt-4 space-y-2.5 min-h-[360px]" aria-live="polite">
        {SCRIPT.slice(0, n).map((l, i) => <Row key={i} l={l} />)}
        {n < SCRIPT.length && n > 0 && <li className="pl-6 text-[13px] text-faint">Working…</li>}
      </ol>
    </div>
  );
}

function Avatar({ l, tone }: { l: string; tone: "a" | "b" }) {
  return (
    <span className={`grid place-items-center h-7 w-7 rounded-full text-[12px] font-semibold ring-2 ring-[#080a09] ${tone === "a" ? "bg-accent text-accent-ink" : "bg-[#eef1e9] text-black"}`}>{l}</span>
  );
}

function Row({ l }: { l: Line }) {
  if (l.kind === "person") {
    return (
      <li className="flex gap-3 plexus-in">
        <Avatar l={l.who[0]} tone={l.tone} />
        <div className="min-w-0">
          <div className="text-[12px] text-faint">{l.who}, {l.role}</div>
          <p className="text-[14px] leading-snug">{l.text}</p>
        </div>
      </li>
    );
  }
  if (l.kind === "done") {
    return (
      <li className="plexus-in mt-3 rounded-xl bg-accent text-accent-ink px-4 py-3 text-[14px] font-medium">{l.text}</li>
    );
  }
  return (
    <li className="plexus-in flex items-center gap-3 pl-1.5 text-[13px] text-muted">
      <span className={`h-1.5 w-1.5 rounded-full ${l.ok ? "bg-accent" : "bg-[#3a413a]"}`} />
      {l.text}
    </li>
  );
}
