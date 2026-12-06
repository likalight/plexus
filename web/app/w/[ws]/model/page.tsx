import Link from "next/link";
import { requireMember } from "@/lib/authz";
import { PageHeader, ago } from "@/components/ui";
import { customEndpoint, workspaceModels } from "@/lib/workspace-models";
import { evalCandidates, evalSummaries, traceStats } from "@/lib/intelligence";
import { DEFAULT_BY_KIND, ROUTE_KINDS, isAuto } from "@/lib/routing";
import { isCliModel } from "@/lib/engines";
import { AutoRefresh } from "@/components/auto-refresh";
import * as A from "../actions";

const fmt = (n: number) => n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n);
const short = (m: string) => m.split(":").slice(1).join(":") || m;

const Section = ({ id, n, title, sub, children }: { id: string; n: number; title: string; sub: string; children: React.ReactNode }) => (
  <section id={id} className="card p-4 md:p-5 scroll-mt-20">
    <div className="flex items-baseline gap-2"><span className="font-mono text-[12px] text-accent">0{n}</span><h2 className="font-medium">{title}</h2></div>
    <p className="text-[12px] text-muted mt-0.5 mb-4 leading-relaxed max-w-2xl">{sub}</p>
    {children}
  </section>
);

/**
 * Own your intelligence: bring your own model, measure it on your past work, train it on your agents'
 * conversations, and route each kind of work to the model that's good enough for it.
 */
export default async function YourModel({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws, role } = await requireMember(slug);
  const admin = role === "admin";
  const [ep, choices, candidates, evals, traces] = await Promise.all([
    customEndpoint(ws.id), workspaceModels(ws.id), evalCandidates(ws.id), evalSummaries(ws.id), traceStats(ws.id),
  ]);
  const models = choices.filter((c) => !isAuto(c.id));
  const apiModels = models.filter((c) => !isCliModel(c.id));
  const routing = ws.rules?.routing;
  const keep = ws.rules?.keepTraces !== false;
  const latestFor = (model: string) => evals.find((e) => e.model === model && e.avgScore != null);
  const running = evals.some((e) => e.open > 0);
  const ownDefault = routing?.own ?? apiModels.find((m) => m.id.startsWith("custom:"))?.id ?? "";

  const steps = [
    { href: "#endpoint", label: "Your endpoint", value: ep ? `${ep.models.length} model${ep.models.length === 1 ? "" : "s"}` : "Not connected", done: !!ep },
    { href: "#evals", label: "Evals", value: evals[0]?.avgScore != null ? `${short(evals[0].model)}: ${evals[0].avgScore}/100` : `${candidates.length} tasks ready`, done: evals.some((e) => e.avgScore != null) },
    { href: "#training", label: "Training data", value: `${traces.good} good run${traces.good === 1 ? "" : "s"}`, done: traces.good > 0 },
    { href: "#routing", label: "Routing", value: routing ? "Auto is on" : "Off", done: !!routing },
  ];

  return (
    <div>
      <AutoRefresh when={running} />
      <PageHeader title="Your model" sub="Use your own model where it's good enough, measure it on your past work, and train it on what your agents did." />
      <div className="max-w-4xl mx-auto p-4 md:p-6 space-y-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
          {steps.map((s, i) => (
            <a key={s.href} href={s.href} className="card p-3 hover:border-line-strong">
              <div className="flex items-center gap-1.5 text-[11px] text-faint"><span className={`h-1.5 w-1.5 rounded-full ${s.done ? "bg-accent" : "bg-line-strong"}`} />Step {i + 1}</div>
              <div className="mt-1 text-[13px] font-medium">{s.label}</div>
              <div className="text-[12px] text-muted truncate">{s.value}</div>
            </a>
          ))}
        </div>

        <Section id="endpoint" n={1} title="Bring your own model" sub="Connect any OpenAI-compatible endpoint: an open-weight model on vLLM or Ollama, Together, Fireworks, or your company's gateway. Its models show up in every model picker.">
          {ep ? (
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <code className="font-mono text-[12px] text-muted">{ep.baseUrl}</code>
              {ep.models.map((m) => <span key={m} className="chip font-mono">{m}</span>)}
              <Link href={`/w/${slug}/settings?tab=models`} className="btn-ghost h-7 ml-auto">Change</Link>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 text-[13px] text-muted">
              No endpoint yet. You can still run evals on any API model to set a baseline.
              {admin && <Link href={`/w/${slug}/settings?tab=models`} className="btn-primary h-8">Connect an endpoint</Link>}
            </div>
          )}
        </Section>

        <Section id="evals" n={2} title="Evals from your past tasks" sub="Replay tasks your team already finished with a candidate model. Each replay starts from the same commit with the same request and plan, runs your tests, and a judge model compares the result with the change your team kept. Nothing touches the original tasks.">
          {evals.length > 0 && (
            <div className="overflow-x-auto -mx-1 mb-5">
              <table className="w-full text-[13px]">
                <thead><tr className="text-left text-[11px] text-faint">
                  <th className="font-normal px-1 py-1.5">Model</th><th className="font-normal px-1">Score</th><th className="font-normal px-1 hidden sm:table-cell">Tests pass</th>
                  <th className="font-normal px-1 hidden sm:table-cell">Finished</th><th className="font-normal px-1 hidden md:table-cell">Tokens</th><th className="font-normal px-1">Cases</th><th className="font-normal px-1 text-right">When</th>
                </tr></thead>
                <tbody className="divide-y divide-line">
                  {evals.map((e) => (
                    <tr key={e.id}>
                      <td className="px-1 py-2"><Link href={`/w/${slug}/model/evals/${e.id}`} className="font-mono text-[12px] hover:text-accent">{short(e.model)}</Link></td>
                      <td className="px-1 font-medium">{e.avgScore != null ? `${e.avgScore}/100` : "–"}</td>
                      <td className="px-1 hidden sm:table-cell">{e.testsRate != null ? `${e.testsRate}%` : "–"}</td>
                      <td className="px-1 hidden sm:table-cell">{e.finishedRate != null ? `${e.finishedRate}%` : "–"}</td>
                      <td className="px-1 hidden md:table-cell text-muted">{fmt(e.tokens)}</td>
                      <td className="px-1 text-muted">{e.open ? <span className="text-accent live-dot">{e.done + e.failed}/{e.total}</span> : `${e.done}/${e.total}${e.failed ? ` · ${e.failed} failed` : ""}`}{e.status === "cancelled" && " · stopped"}</td>
                      <td className="px-1 text-right text-faint text-[12px]" suppressHydrationWarning>{ago(e.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {admin ? (candidates.length ? (
            <form action={A.startEval.bind(null, slug)} className="space-y-3">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block space-y-1"><span className="label">Model to test</span>
                  <select name="model" defaultValue={ownDefault || apiModels[0]?.id} className="input">{apiModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
                </label>
                <label className="block space-y-1"><span className="label">Judge</span>
                  <select name="judge" defaultValue={apiModels.find((m) => m.id === ws.defaultModel)?.id ?? apiModels.find((m) => !m.id.startsWith("custom:"))?.id} className="input">{apiModels.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
                </label>
              </div>
              <fieldset>
                <legend className="label mb-1">Tasks to replay ({candidates.length} with a recorded build)</legend>
                <div className="card divide-y divide-line max-h-64 overflow-y-auto">
                  {candidates.slice(0, 50).map((c, i) => (
                    <label key={c.id} className="flex items-center gap-3 px-3 h-10 text-[13px] cursor-pointer hover:bg-raised/50">
                      <input type="checkbox" name="task" value={c.id} defaultChecked={i < 10} />
                      <span className="font-mono text-[12px] text-faint w-16 shrink-0">{ws.taskPrefix}-{c.number}</span>
                      <span className="flex-1 truncate">{c.title}</span>
                      {c.size && <span className="chip h-5 font-mono">{c.size}</span>}
                      <span className="text-[11px] text-faint w-20 text-right">{c.prState === "merged" ? "merged" : c.status === "done" ? "done" : c.status.replace("_", " ")}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="flex flex-wrap items-center gap-3">
                <button className="btn-primary">Start eval</button>
                <span className="text-[12px] text-faint">Runs alongside your agents, after their work. Each replay uses the tested model&apos;s tokens, plus a short judging call.</span>
              </div>
            </form>
          ) : <p className="text-[13px] text-muted">No past tasks to replay yet. Every task built from now on becomes one: its starting commit and its change are recorded when the build finishes.</p>)
            : <p className="text-[13px] text-muted">Admins can start evals.</p>}
        </Section>

        <Section id="training" n={3} title="Training data from your agents" sub="Every run of the built-in agent is kept with its full conversation: the request, each file it read, each command and edit, and how it finished. Export the runs whose work your team kept and fine-tune your own model on them. Claude Code and Codex runs aren't included: their conversations stay inside those tools.">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
            {[["Recorded runs", traces.total], ["Work kept", traces.good], ["Still open", traces.open], ["Thrown away", traces.bad]].map(([l, v]) => (
              <div key={l as string} className="rounded-lg bg-raised border border-line p-3"><div className="text-[11px] text-faint">{l}</div><div className="text-[20px] font-medium mt-0.5">{v}</div></div>
            ))}
          </div>
          {Object.keys(traces.kinds).length > 0 && <p className="text-[12px] text-muted mb-4">{Object.entries(traces.kinds).map(([k, n]) => `${n} ${k}`).join(" · ")}</p>}
          {admin && (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <a href={`/api/w/${slug}/traces?set=good`} className={`btn-primary h-9 ${traces.good ? "" : "pointer-events-none opacity-50"}`} download>Download kept runs (JSONL)</a>
                <a href={`/api/w/${slug}/traces?set=good&kind=build`} className={`btn-ghost h-9 ${traces.good ? "" : "pointer-events-none opacity-50"}`} download>Builds only</a>
                <a href={`/api/w/${slug}/traces?set=all`} className={`btn-ghost h-9 ${traces.total ? "" : "pointer-events-none opacity-50"}`} download>Everything</a>
              </div>
              <details className="text-[13px]">
                <summary className="cursor-pointer text-muted">How to use it</summary>
                <ol className="list-decimal pl-5 mt-2 space-y-1 text-muted leading-relaxed">
                  <li>Each line is one run in the OpenAI chat format with tools, which OpenAI, Together, Fireworks and open-source trainers like Axolotl accept.</li>
                  <li>Fine-tune an open-weight coding model on it (start with a few hundred kept runs) and serve it behind an OpenAI-compatible endpoint.</li>
                  <li>Add it under step 1, run an eval against your current model, and route the kinds of work where it scores well (step 4).</li>
                </ol>
              </details>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <form action={A.saveTraceSetting.bind(null, slug)} className="flex items-center gap-2">
                  <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" name="keepTraces" defaultChecked={keep} />Keep agent conversations</label>
                  <button className="btn-ghost h-8">Save</button>
                </form>
                {traces.total > 0 && <form action={A.deleteTraces.bind(null, slug)} className="ml-auto"><button className="btn-ghost h-8 text-danger">Delete all {traces.total}</button></form>}
              </div>
              <p className="text-[12px] text-faint">They contain your code. They stay in this workspace&apos;s database and leave only when an admin downloads them.</p>
            </div>
          )}
        </Section>

        <Section id="routing" n={4} title="Route work between models" sub='Turn on "Auto" and each agent run goes to the model that fits it: your own model for frequent, smaller work, a frontier model for planning and big changes. Pick "Auto: your model + frontier" in the task box, or make it the default in Settings → General.'>
          {admin ? (
            <form action={A.saveRouting.bind(null, slug)} className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <label className="block space-y-1"><span className="label">Your model</span>
                  <select name="own" defaultValue={ownDefault} className="input" required>
                    <option value="" disabled>Choose…</option>
                    {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                  {routing?.own && latestFor(routing.own) && <span className="text-[11px] text-faint">Latest eval: {latestFor(routing.own)!.avgScore}/100</span>}
                </label>
                <label className="block space-y-1"><span className="label">Frontier model</span>
                  <select name="frontier" defaultValue={routing?.frontier ?? (isAuto(ws.defaultModel) ? models[0]?.id : ws.defaultModel)} className="input" required>
                    {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                  </select>
                  {routing?.frontier && latestFor(routing.frontier) && <span className="text-[11px] text-faint">Latest eval: {latestFor(routing.frontier)!.avgScore}/100</span>}
                </label>
              </div>
              <div className="card divide-y divide-line">
                {ROUTE_KINDS.map((k) => (
                  <div key={k.id} className="flex items-center gap-3 px-3 py-2">
                    <div className="flex-1 min-w-0"><div className="text-[13px]">{k.label}</div><div className="text-[11px] text-faint">{k.hint}</div></div>
                    <select name={`k_${k.id}`} defaultValue={routing?.byKind?.[k.id] ?? DEFAULT_BY_KIND[k.id]} className="input h-8 w-auto" aria-label={`${k.label} model`}>
                      <option value="own">Your model</option><option value="frontier">Frontier</option>
                    </select>
                  </div>
                ))}
              </div>
              <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="fallback" defaultChecked={routing?.fallback !== false} className="mt-0.5" />
                <span>Hand over to the frontier model when your model errors or can&apos;t finish<span className="block text-[12px] text-faint">The frontier model continues in the same sandbox, and the task shows the hand-over.</span></span>
              </label>
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary">{routing ? "Save routing" : "Turn on Auto"}</button>
                {routing && <button name="off" value="1" formNoValidate className="btn-ghost text-danger">Turn off</button>}
              </div>
            </form>
          ) : routing ? (
            <p className="text-[13px] text-muted">Auto sends work between {short(routing.own)} and {short(routing.frontier)}.</p>
          ) : <p className="text-[13px] text-muted">Off. Admins can turn it on.</p>}
        </Section>
      </div>
    </div>
  );
}

export const dynamic = "force-dynamic";
