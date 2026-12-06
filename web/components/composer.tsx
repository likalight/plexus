"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { MODEL_CHOICES } from "@/lib/models";

/** Plain-English task composer. "Build" plans then waits for approval; "Plan only" is the same, labelled for review. */
export function Composer({ ws, defaultModel, compact = false, initial = "", initialMode = "task", repos = [], choices }: {
  choices?: { id: string; label: string }[]; ws: string; defaultModel: string; compact?: boolean; initial?: string; initialMode?: "task" | "plan" | "ask"; repos?: { id: string; fullName: string }[] }) {
  const [repoId, setRepoId] = useState(repos[0]?.id ?? "");
  const router = useRouter();
  const [prompt, setPrompt] = useState(initial);
  const [mode, setMode] = useState<"task" | "plan" | "ask">(initialMode);
  const [model, setModel] = useState(defaultModel);
  const [priority, setPriority] = useState<"high" | "medium" | "low">("medium");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [images, setImages] = useState<string[]>([]);
  // Screenshots and designs are shrunk in the browser so a few fit in one request.
  const addFiles = async (files: FileList | File[]) => {
    const out: string[] = [];
    for (const f of Array.from(files).filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type)).slice(0, 4 - images.length)) {
      out.push(await shrink(f).catch(() => ""));
    }
    const ok = out.filter(Boolean);
    if (ok.length < out.length) setErr("Some images couldn't be read");
    setImages((cur) => [...cur, ...ok].slice(0, 4));
  };

  async function submit() {
    if (prompt.trim().length < 3 || busy) return;
    setBusy(true); setErr("");
    const r = await fetch(`/api/w/${ws}/tasks`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, mode, model, priority, ...(repoId ? { repoId } : {}), ...(images.length ? { images } : {}) }) });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(j.error ?? "Could not create the task");
    router.push(`/w/${ws}/t/${j.number}`);
  }

  const list = choices ?? MODEL_CHOICES;
  const models = list.some((m) => m.id === model) ? list : [{ id: model, label: model }, ...list];
  return (
    <div className="card p-3 focus-within:border-line-strong">
      <div className="flex items-center gap-1 mb-2">
        {(["task", "plan", "ask"] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)}
            className={`h-6 px-2 rounded-md text-[12px] ${mode === m ? "bg-accent/15 text-accent" : "text-muted hover:text-text"}`}>
            {m === "task" ? "Task" : m === "plan" ? "Plan" : "Ask"}
          </button>
        ))}
        <span className="ml-1 text-[12px] text-faint">{mode === "task" ? "Agents plan, then build after you approve" : mode === "plan" ? "Agents draft a plan for the team to refine" : "Ask about the codebase. Nothing gets changed"}</span>
      </div>
      <textarea autoFocus={!!initial} value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={compact ? 2 : 4}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit(); }}
        onPaste={(e) => { const files = Array.from(e.clipboardData.files); if (files.length) { e.preventDefault(); void addFiles(files); } }}
        placeholder="Describe the change in plain English, e.g. Add an Export to CSV button to the invoices page that respects the current filters"
        className="w-full resize-none bg-transparent outline-none text-[14px] leading-relaxed placeholder:text-faint" />
      {!!images.length && (
        <div className="mt-2 flex flex-wrap gap-2">
          {images.map((src, i) => (
            <div key={i} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt={`Attached image ${i + 1}`} className="h-16 w-16 rounded-md object-cover border border-line" />
              <button onClick={() => setImages(images.filter((_, j) => j !== i))} aria-label={`Remove image ${i + 1}`}
                className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-raised border border-line text-[11px] leading-none">×</button>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {mode !== "ask" && images.length < 4 && (
          <label className="btn-ghost h-7 px-2 text-[12px] cursor-pointer" title="Attach screenshots or designs (or paste them)">
            Add images
            <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple className="sr-only" onChange={(e) => { if (e.target.files) void addFiles(e.target.files); e.target.value = ""; }} />
          </label>
        )}
        <select value={priority} onChange={(e) => setPriority(e.target.value as typeof priority)} className="input h-7 w-auto px-2 text-[12px]">
          <option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option>
        </select>
        {repos.length > 1 && (
          <select value={repoId} onChange={(e) => setRepoId(e.target.value)} aria-label="Repository" className="input h-7 w-auto px-2 text-[12px] max-w-[200px] font-mono">
            {repos.map((r) => <option key={r.id} value={r.id}>{r.fullName.replace(/^local:.*\//, "local/")}</option>)}
          </select>
        )}
        <select value={model} onChange={(e) => setModel(e.target.value)} className="input h-7 w-auto px-2 text-[12px] max-w-[200px]">
          {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
        <span className="flex-1" />
        {err && <span className="text-danger text-[12px]">{err}</span>}
        <span className="kbd hidden sm:inline">⌘↵</span>
        <button onClick={submit} disabled={busy || prompt.trim().length < 3} className="btn-primary">{busy ? "Starting…" : mode === "ask" ? "Ask" : "Start"}</button>
      </div>
    </div>
  );
}

/** Downscale to at most 1600px on the long side and re-encode as JPEG (GIFs stay as they are). */
async function shrink(f: File): Promise<string> {
  const read = () => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(f); });
  if (f.type === "image/gif") { if (f.size > 1_400_000) throw new Error("too big"); return read(); }
  const bmp = await createImageBitmap(f);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  for (const q of [0.85, 0.7, 0.55]) {
    const url = c.toDataURL("image/jpeg", q);
    if (url.length * 0.75 < 1_400_000) return url;
  }
  throw new Error("too big");
}
