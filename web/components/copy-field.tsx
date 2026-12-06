"use client";
import { useState } from "react";

/** A read-only value with a Copy button. */
export function CopyField({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* select it by hand */ }
  };
  return (
    <div className="flex gap-2">
      <label className="sr-only" htmlFor="copy-field">{label}</label>
      <input id="copy-field" readOnly value={value} onFocus={(e) => e.currentTarget.select()} className="input flex-1 font-mono text-[12px]" />
      <button type="button" onClick={copy} className="btn-secondary h-9" aria-live="polite">{done ? "Copied" : "Copy"}</button>
    </div>
  );
}
