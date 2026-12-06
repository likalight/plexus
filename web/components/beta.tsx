"use client";
import { useEffect, useState } from "react";

const KEY = "plexus-beta";
const EVENT = "plexus-beta-change";

/** Beta mode is per device, like a browser setting: on here doesn't turn it on for anyone else. */
export function useBeta() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = () => { try { setOn(localStorage.getItem(KEY) === "1"); } catch { setOn(false); } };
    read();
    window.addEventListener(EVENT, read);
    window.addEventListener("storage", read);
    return () => { window.removeEventListener(EVENT, read); window.removeEventListener("storage", read); };
  }, []);
  const set = (v: boolean) => {
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* storage blocked: applies until reload */ }
    setOn(v);
    window.dispatchEvent(new Event(EVENT));
  };
  return [on, set] as const;
}

/** Renders its children only while beta mode is on for this device. */
export function Beta({ children }: { children: React.ReactNode }) {
  const [on] = useBeta();
  return on ? <>{children}</> : null;
}

export function BetaSwitch() {
  const [on, set] = useBeta();
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="mt-1" />
      <span>
        <span className="block text-[13px]">Show beta features on this device</span>
        <span className="block text-[12px] text-muted">Early features that may change, starting with your own model endpoint in Settings → Models &amp; keys. Applies instantly, only in this browser.</span>
      </span>
    </label>
  );
}
