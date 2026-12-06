"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/logo";
import { Notifier } from "@/components/notifier";

type Props = {
  /** Event mode: only what a hackathon team needs (the rest stays reachable by URL). */
  lean?: boolean;
  ws: { slug: string; name: string; avatar?: string | null }; user: { name: string }; role: string;
  weekTasks: number; inbox: number; support?: number; spaces: { slug: string; name: string }[];
};

const I = {
  usage: "M4 20V10m6 10V4m6 16v-7m4 7H2",
  model: "M9 3v3m6-3v3M9 18v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3M6 6h12v12H6zm4 4h4v4h-4z",
  home: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
  inbox: "M3 13h5l1.5 3h5L16 13h5M5 5h14l2 8v6H3v-6z",
  support: "M4 13a8 8 0 1 1 16 0v4a2 2 0 0 1-2 2h-2v-6h4M4 13v4a2 2 0 0 0 2 2h2v-6H4",
  tasks: "M4 6h16M4 12h16M4 18h10",
  plans: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  skills: "M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8-4.3-4.1 5.9-.9z",
  memory: "M5 4h11l3 3v13H5zM9 9h6M9 13h6M9 17h3",
  health: "M3 12h4l2-5 4 10 2-5h6",
  audit: "M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z",
  ask: "M5 5h14v10H9l-4 4z",
  automations: "M13 3 5 13.5h6L10 21l8-10.5h-6z",
  guides: "M4 5h7a3 3 0 0 1 3 3v12a2 2 0 0 0-2-2H4zM20 5h-4a3 3 0 0 0-3 3",
  settings: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 12h2m12 0h2M12 4v2m0 12v2M6.3 6.3l1.4 1.4m8.6 8.6 1.4 1.4m0-11.4-1.4 1.4m-8.6 8.6-1.4 1.4",
};

function Icon({ d }: { d: string }) {
  return <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
}

function ThemeSwitch() {
  const [light, setLight] = useState(false);
  useEffect(() => { setLight(document.documentElement.dataset.theme === "light"); }, []);
  const flip = () => {
    const next = !light;
    setLight(next);
    if (next) document.documentElement.dataset.theme = "light"; else delete document.documentElement.dataset.theme;
    try { localStorage.setItem("plexus-theme", next ? "light" : "dark"); } catch { /* storage blocked: still switches for this visit */ }
  };
  return <button onClick={flip} className="text-[12px] text-muted hover:text-text">{light ? "Dark theme" : "Light theme"}</button>;
}

export function Sidebar({ ws, user, role, weekTasks, inbox, support = 0, spaces, lean = false }: Props) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const base = `/w/${ws.slug}`;
  const item = (href: string, label: string, icon: string, badge?: number) => {
    const active = href === base ? path === base : path.startsWith(href);
    return (
      <Link key={href} href={href} onClick={() => setOpen(false)}
        className={`flex items-center gap-2.5 rounded-md px-2 h-8 text-[13px] ${active ? "bg-raised text-text" : "text-muted hover:text-text hover:bg-raised/60"}`}>
        <Icon d={icon} /><span className="flex-1">{label}</span>
        {!!badge && <span className="rounded bg-accent/15 text-accent px-1.5 text-[11px] font-medium">{badge}</span>}
      </Link>
    );
  };
  const group = (label: string) => <div className="label px-2 pt-4 pb-1">{label}</div>;

  return (
    <>
      <button onClick={() => setOpen(true)} className="md:hidden fixed top-3 left-3 z-30 btn-secondary h-8 w-8 p-0" aria-label="Menu">≡</button>
      {open && <div className="md:hidden fixed inset-0 z-30 bg-black/50" onClick={() => setOpen(false)} />}
      <aside className={`${open ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 fixed md:static z-40 inset-y-0 left-0 w-60 shrink-0 bg-panel border-r border-line flex flex-col transition-transform`}>
        <div className="px-3 pt-3 pb-2">
          <div className="flex items-center justify-between"><Logo small /><span className="chip capitalize">{role}</span></div>
          <details className="mt-3 group">
            <summary className="list-none cursor-pointer rounded-md border border-line px-2 h-8 flex items-center justify-between text-[13px] hover:border-line-strong">
              <span className="flex items-center gap-2 min-w-0">
                {ws.avatar
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={ws.avatar} alt="" className="h-5 w-5 rounded object-cover shrink-0" />
                  : <span className="h-5 w-5 rounded bg-raised grid place-items-center text-[11px] font-semibold shrink-0">{ws.name.slice(0, 1).toUpperCase()}</span>}
                <span className="truncate">{ws.name}</span>
              </span><span className="text-faint">⌄</span>
            </summary>
            <div className="mt-1 card p-1">
              {spaces.map((s) => <Link key={s.slug} href={`/w/${s.slug}`} className="block rounded px-2 py-1.5 text-[13px] hover:bg-raised">{s.name}</Link>)}
              <Link href="/onboarding?new=1" className="block rounded px-2 py-1.5 text-[13px] text-accent hover:bg-raised">+ New workspace</Link>
            </div>
          </details>
        </div>
        <nav className="flex-1 overflow-y-auto scroll-thin px-2 pb-3">
          {item(base, "Home", I.home)}
          {item(`${base}/inbox`, "Inbox", I.inbox, inbox)}
          {group("Work")}
          {!lean && item(`${base}/support`, "Support", I.support, support)}
          {item(`${base}/agents`, "Agents", I.automations)}
          {item(`${base}/tasks`, "Tasks", I.tasks)}
          {item(`${base}/plans`, "Plans", I.plans)}
          {item(`${base}/ask`, "Ask", I.ask)}
          {!lean && item(`${base}/automations`, "Automations", I.automations)}
          {group("Team context")}
          {item(`${base}/skills`, "Skills", I.skills)}
          {!lean && item(`${base}/memory`, "Memory", I.memory)}
          {!lean && item(`${base}/guides`, "Guides", I.guides)}
          {group("Insight")}
          {!lean && item(`${base}/health`, "Health", I.health)}
          {!lean && item(`${base}/model`, "Your model", I.model)}
          {item(`${base}/usage`, "Usage", I.usage)}
          {!lean && item(`${base}/audit`, "Audit log", I.audit)}
          <div className="pt-4">{item(`${base}/settings`, "Settings", I.settings)}</div>
        </nav>
        <div className="border-t border-line p-3 space-y-2">
          <Notifier ws={ws.slug} />
          <ThemeSwitch />
          <div className="text-[12px] text-muted">{weekTasks} task{weekTasks === 1 ? "" : "s"} this week</div>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              <span className="grid place-items-center h-6 w-6 rounded-full bg-raised text-[11px] font-semibold">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="truncate text-[13px]">{user.name}</span>
            </div>
            <Link href="/api/auth/signout" prefetch={false} className="text-[12px] text-faint hover:text-text">Sign out</Link>
          </div>
        </div>
      </aside>
    </>
  );
}
