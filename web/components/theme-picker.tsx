"use client";
import { useEffect, useState } from "react";

type Mode = "light" | "dark" | "system";

function apply(mode: Mode) {
  const light = mode === "light" || (mode === "system" && window.matchMedia("(prefers-color-scheme: light)").matches);
  if (light) document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
}

/** Light, dark, or follow the operating system. Saved per device. */
export function ThemePicker() {
  const [mode, setMode] = useState<Mode>("dark");
  useEffect(() => {
    let m: Mode = "dark";
    try { const v = localStorage.getItem("plexus-theme"); if (v === "light" || v === "system") m = v; } catch { /* storage blocked */ }
    setMode(m);
  }, []);
  useEffect(() => {
    if (mode !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [mode]);
  const pick = (m: Mode) => {
    setMode(m); apply(m);
    try { localStorage.setItem("plexus-theme", m); } catch { /* applies until reload */ }
  };
  return (
    <div className="flex gap-1 rounded-lg border border-line p-0.5 w-fit" role="radiogroup" aria-label="Theme">
      {(["light", "dark", "system"] as const).map((m) => (
        <button key={m} role="radio" aria-checked={mode === m} onClick={() => pick(m)}
          className={`h-7 px-3 rounded-md text-[12px] capitalize ${mode === m ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{m}</button>
      ))}
    </div>
  );
}
