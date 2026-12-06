"use client";
import { useEffect, useState, useTransition } from "react";
import { Logo } from "@/components/logo";
import { MODEL_CHOICES } from "@/lib/models";
import { finishOnboarding, myRepos } from "./actions";

const ROLES = [
  { id: "engineer", title: "Engineer", body: "Set the guardrails and turn the team's builds into merge-ready PRs." },
  { id: "designer", title: "Designer", body: "Make UI changes yourself instead of waiting in the queue." },
  { id: "pm", title: "Product manager", body: "Try ideas against the real product before they hit the roadmap." },
  { id: "other", title: "Something else", body: "Ops, support, founder, student…" },
];

type EventInfo = { name: string | null; providers: string[]; cap: number };

export function Wizard({ name, hosted, canCreateRepo, event }: { name: string; hosted: boolean; canCreateRepo: boolean; event: EventInfo }) {
  const [step, setStep] = useState(0);
  const [role, setRole] = useState("");
  const [workspace, setWorkspace] = useState(name ? `${name.split(" ")[0]}'s workspace` : "");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [repos, setRepos] = useState<{ fullName: string; defaultBranch: string; private: boolean }[] | null>(null);
  const [data, setData] = useState<"sample" | "real">("sample");
  const [env, setEnv] = useState("");
  const [fresh, setFresh] = useState(canCreateRepo);
  const [newName, setNewName] = useState("");
  const [priv, setPriv] = useState(false);
  const [model, setModel] = useState((MODEL_CHOICES.find((m) => event.providers.includes(m.id.split(":")[0])) ?? MODEL_CHOICES[0]).id);
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => { myRepos().then(setRepos).catch(() => setRepos(null)); }, []);
  const provider = model.split(":")[0];
  const steps = ["Role", "Workspace", "Repository", "Preview data", "Model"];
  const repoOk = fresh ? /^[\w.-]{1,100}$/.test(newName.trim()) : (hosted ? /^[\w.-]+\/[\w.-]+$/ : /^(local:\/.+|[\w.-]+\/[\w.-]+)$/).test(repo.trim());
  const valid = [!!role, workspace.trim().length > 1, repoOk, true, true][step];
  const eventCovers = event.providers.includes(provider);

  const finish = () => start(async () => {
    setErr("");
    try {
      await finishOnboarding({ role, workspace, repo: fresh ? "pending/new" : repo.trim(), branch, previewData: data, env, model,
        provider: provider === "mock" ? undefined : provider, key: key || undefined,
        newRepo: fresh ? { name: newName.trim(), private: priv } : undefined });
    } catch (e) {
      const m = (e as Error).message;
      if (!m.includes("NEXT_REDIRECT")) setErr(m);
    }
  });

  const Card = ({ on, title, body, onClick, badge }: { on: boolean; title: string; body: string; onClick: () => void; badge?: string }) => (
    <button type="button" onClick={onClick} className={`text-left rounded-xl border p-4 transition-colors ${on ? "border-accent/60 bg-accent/8" : "border-line bg-panel hover:border-line-strong"}`}>
      <div className="flex items-center gap-2"><span className="font-medium text-[14px]">{title}</span>{badge && <span className="chip h-4 text-accent border-accent/30">{badge}</span>}
        <span className={`ml-auto h-4 w-4 rounded-full border ${on ? "border-accent bg-accent shadow-[inset_0_0_0_3px_var(--panel)]" : "border-line-strong"}`} /></div>
      <p className="mt-1 text-[12px] text-muted leading-relaxed">{body}</p>
    </button>
  );

  return (
    <main className="min-h-dvh px-4 py-10 grid place-items-center">
      <div className="w-full max-w-xl">
        <Logo />
        <div className="mt-8 flex gap-1.5">{steps.map((s, i) => <span key={s} className={`h-1 flex-1 rounded-full ${i <= step ? "bg-accent" : "bg-line"}`} title={s} />)}</div>

        {step === 0 && <>
          <h1 className="mt-6 text-2xl font-semibold">What&apos;s your role?</h1>
          <p className="mt-1 text-muted">It tunes the defaults. Everyone can still do everything their workspace role allows.</p>
          <div className="mt-5 grid sm:grid-cols-2 gap-3">{ROLES.map((r) => <Card key={r.id} on={role === r.id} title={r.title} body={r.body} onClick={() => setRole(r.id)} />)}</div>
          <p className="mt-5 text-[12.5px] text-muted">Joining a teammate&apos;s workspace? Don&apos;t make a new one: ask them for the team join link (Settings → Team).</p>
        </>}

        {step === 1 && <>
          <h1 className="mt-6 text-2xl font-semibold">Name your workspace</h1>
          <p className="mt-1 text-muted">Your team, class group or project. You&apos;ll be its admin.</p>
          <input autoFocus value={workspace} onChange={(e) => setWorkspace(e.target.value)} className="input mt-5 h-11 text-[15px]" />
        </>}

        {step === 2 && <>
          <h1 className="mt-6 text-2xl font-semibold">{fresh ? "Start your project's repo" : "Connect a repository"}</h1>
          <p className="mt-1 text-muted">Agents work on a copy in a sandbox. Nothing reaches the repo until someone opens and merges a PR.</p>
          {canCreateRepo && (
            <div className="mt-5 grid sm:grid-cols-2 gap-3">
              <Card on={fresh} title="Start a new repo" badge={event.name ? "Hackathon" : undefined} body="A fresh GitHub repo for a project you're starting today. Agents build the first version with you." onClick={() => setFresh(true)} />
              <Card on={!fresh} title="Use an existing repo" body="Connect code you already have on GitHub." onClick={() => setFresh(false)} />
            </div>
          )}
          {fresh ? (
            <div className="mt-4 space-y-3">
              <label className="block"><span className="label">Repo name</span>
                <input autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="team-name-project" className="input mt-1 font-mono" /></label>
              <label className="flex items-center gap-2 text-[13px] text-muted"><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Private repo</label>
              <p className="text-[12px] text-faint">It&apos;s created on your GitHub account with a README. Teammates who join with your team link get push access.</p>
            </div>
          ) : <>
            {repos && repos.length > 0 && (
              <select value={repos.some((x) => x.fullName === repo) ? repo : ""} onChange={(e) => { const r = repos.find((x) => x.fullName === e.target.value); if (r) { setRepo(r.fullName); setBranch(r.defaultBranch); } }} className="input mt-5">
                <option value="">Pick one of your GitHub repos…</option>
                {repos.map((r) => <option key={r.fullName} value={r.fullName}>{r.fullName}{r.private ? " (private)" : ""}</option>)}
              </select>
            )}
            <div className="mt-3 grid grid-cols-[1fr_120px] gap-2">
              <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={hosted ? "owner/name" : "owner/name  or  local:/path/to/folder"} className="input font-mono" />
              <input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" className="input font-mono" />
            </div>
            {!repos && <p className="mt-2 text-[12px] text-faint">{hosted ? "Paste owner/name for a public repo. Private repos and PRs need GitHub sign-in." : "Sign in with GitHub to pick from your repos and open PRs. Public repos and local folders work without it."}</p>}
          </>}
        </>}

        {step === 3 && <>
          <h1 className="mt-6 text-2xl font-semibold">What data should previews use?</h1>
          <p className="mt-1 text-muted">You can change this later in Settings.</p>
          <div className="mt-5 grid gap-3">
            <Card on={data === "sample"} title="Sample data" badge="Recommended" body="Realistic placeholder users and records. Nothing touches your real systems." onClick={() => setData("sample")} />
            <Card on={data === "real"} title="My real data" body="Add environment variables so previews connect to your own databases and services." onClick={() => setData("real")} />
          </div>
          {data === "real" && <textarea value={env} onChange={(e) => setEnv(e.target.value)} rows={4} placeholder={"DATABASE_URL=postgres://…\nAPI_KEY=…"} className="textarea mt-3 font-mono text-[12px]" />}
        </>}

        {step === 4 && <>
          <h1 className="mt-6 text-2xl font-semibold">Pick a model</h1>
          <p className="mt-1 text-muted">{event.providers.length
            ? `${event.name ?? "This event"} covers ${event.providers.join(", ")} models for your team${event.cap ? ` (up to ${(event.cap / 1e6).toLocaleString()}M tokens)` : ""}. No key needed.`
            : "Bring your own key; you pay the provider directly. The offline demo model runs the whole flow without one."}</p>
          <select value={model} onChange={(e) => setModel(e.target.value)} className="input mt-5">
            {MODEL_CHOICES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
          {provider !== "mock" && !eventCovers && (
            <input value={key} onChange={(e) => setKey(e.target.value)} type="password" autoComplete="off" placeholder={`${provider} API key (you can add it later)`} className="input mt-3 font-mono" />
          )}
        </>}

        {err && <p className="mt-4 text-danger text-[13px]">{err}</p>}
        <div className="mt-8 flex items-center">
          {step > 0 && <button onClick={() => setStep(step - 1)} className="btn-ghost">← Back</button>}
          <span className="flex-1" />
          {step < steps.length - 1
            ? <button disabled={!valid} onClick={() => setStep(step + 1)} className="btn-primary h-9 px-4">Continue</button>
            : <button disabled={pending} onClick={finish} className="btn-primary h-9 px-4">{pending ? "Setting up…" : "Start setup"}</button>}
        </div>
      </div>
    </main>
  );
}
