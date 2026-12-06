"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

/**
 * Browser notifications for this device: when something lands in the Inbox
 * (planner questions, a plan to review, a finished build, a PR to merge), show a system notification.
 */
const SEEN = "plexus.notified";
const read = (): string[] => { try { return JSON.parse(localStorage.getItem(SEEN) ?? "[]"); } catch { return []; } };
const write = (v: string[]) => { try { localStorage.setItem(SEEN, JSON.stringify(v.slice(-300))); } catch {} };

export function Notifier({ ws }: { ws: string }) {
  const router = useRouter();
  const [perm, setPerm] = useState<NotificationPermission | "unsupported">("default");

  useEffect(() => { setPerm(typeof Notification === "undefined" ? "unsupported" : Notification.permission); }, []);

  useEffect(() => {
    if (perm !== "granted") return;
    let first = true;
    const poll = async () => {
      const r = await fetch(`/api/w/${ws}/inbox`).catch(() => null);
      if (!r?.ok) return;
      const { prefix, items } = (await r.json()) as { prefix: string; items: { key: string; number: number; title: string; why: string }[] };
      const seen = new Set(read());
      // On the first poll, only remember what's already there: notify about new things, not old ones.
      for (const it of items) {
        if (seen.has(it.key)) continue;
        seen.add(it.key);
        if (first) continue;
        const n = new Notification(`${it.why}`, { body: `${prefix}-${it.number}: ${it.title}`, tag: it.key });
        n.onclick = () => { window.focus(); router.push(`/w/${ws}/t/${it.number}`); n.close(); };
      }
      write([...seen]);
      first = false;
    };
    poll();
    const i = setInterval(poll, 15_000);
    return () => clearInterval(i);
  }, [perm, ws, router]);

  if (perm === "unsupported" || perm === "granted") return null;
  if (perm === "denied") return <p className="text-[11px] text-faint">Notifications are blocked in this browser.</p>;
  return (
    <button onClick={async () => setPerm(await Notification.requestPermission())}
      className="w-full text-left text-[12px] text-accent hover:underline">Turn on notifications</button>
  );
}
