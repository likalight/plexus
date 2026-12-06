"use client";
import Link from "next/link";
import { useState } from "react";
import { EVENTS, TEMPLATES } from "@/lib/automations-meta";

type Init = { id: string; name: string; prompt: string; trigger: string; every: string | null; atHour: number | null; weekday: number | null; tzOffset: number; event: string | null; mode: string } | null;

export function AutomationForm({ slug, initial, save }: { slug: string; initial: Init; save: (fd: FormData) => Promise<void> }) {
  const [v, setV] = useState(() => initial ?? {
    id: "", name: "", prompt: "", trigger: "schedule", every: "week", atHour: 9, weekday: 1, event: "task.merged", mode: "plan",
    tzOffset: -new Date().getTimezoneOffset(),
  });
  const set = (k: string, x: unknown) => setV((p) => ({ ...p, [k]: x }));
  const tz = v.tzOffset ?? 0;
  return (
    <form action={save} className="card p-4 md:p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="font-medium">{initial ? "Edit automation" : "New automation"}</h2>
        <Link href={`/w/${slug}/automations`} className="text-[12px] text-faint hover:text-text">Cancel</Link>
      </div>
      {!initial && (
        <div className="grid sm:grid-cols-2 gap-2">
          {TEMPLATES.map((tp) => (
            <button type="button" key={tp.name} onClick={() => setV((p) => ({ ...p, ...tp }))} className="text-left rounded-lg border border-line hover:border-line-strong p-3">
              <div className="text-[13px] font-medium">{tp.name}</div>
              <div className="text-[12px] text-muted mt-0.5 line-clamp-2">{tp.prompt}</div>
            </button>
          ))}
        </div>
      )}
      <input type="hidden" name="id" value={v.id ?? ""} />
      <input type="hidden" name="tzOffset" value={tz} />
      <label className="block space-y-1"><span className="label">Name</span>
        <input name="name" value={v.name} onChange={(e) => set("name", e.target.value)} className="input" placeholder="Weekly dependency check" required /></label>
      <label className="block space-y-1"><span className="label">What should the agents do?</span>
        <textarea name="prompt" value={v.prompt} onChange={(e) => set("prompt", e.target.value)} rows={4} className="input h-auto py-2" required
          placeholder="Plain English, like a task. For events, the trigger's details are added below your prompt." /></label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label className="block space-y-1"><span className="label">Starts</span>
          <select name="trigger" value={v.trigger} onChange={(e) => set("trigger", e.target.value)} className="input">
            <option value="schedule">On a schedule</option><option value="event">When something happens</option>
          </select></label>
        <label className="block space-y-1"><span className="label">Then</span>
          <select name="mode" value={v.mode} onChange={(e) => set("mode", e.target.value)} className="input">
            <option value="plan">Plan, and wait for the team</option><option value="task">Plan and build (merging still needs an approver)</option>
          </select></label>
      </div>
      {v.trigger === "schedule" ? (
        <div className="grid sm:grid-cols-3 gap-3">
          <label className="block space-y-1"><span className="label">Every</span>
            <select name="every" value={v.every ?? "day"} onChange={(e) => set("every", e.target.value)} className="input">
              <option value="hour">Hour</option><option value="day">Day</option><option value="weekday">Weekday</option><option value="week">Week</option>
            </select></label>
          {v.every === "week" && (
            <label className="block space-y-1"><span className="label">On</span>
              <select name="weekday" value={v.weekday ?? 1} onChange={(e) => set("weekday", Number(e.target.value))} className="input">
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select></label>
          )}
          {v.every !== "hour" && (
            <label className="block space-y-1"><span className="label">At (UTC{tz >= 0 ? "+" : "−"}{Math.abs(tz / 60)})</span>
              <select name="atHour" value={v.atHour ?? 9} onChange={(e) => set("atHour", Number(e.target.value))} className="input">
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${String(h).padStart(2, "0")}:00`}</option>)}
              </select></label>
          )}
        </div>
      ) : (
        <label className="block space-y-1"><span className="label">When</span>
          <select name="event" value={v.event ?? "task.merged"} onChange={(e) => set("event", e.target.value)} className="input">
            {EVENTS.map((e) => <option key={e.id} value={e.id}>{e.label}</option>)}
          </select>
          {v.event?.startsWith("inbound.") && <span className="block text-[12px] text-faint">This replaces the default task the integration would create. Connect it under Settings → Integrations.</span>}
        </label>
      )}
      <button className="btn-primary">{initial ? "Save" : "Create automation"}</button>
    </form>
  );
}
