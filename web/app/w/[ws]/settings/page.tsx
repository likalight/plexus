import { CopyField } from "@/components/copy-field";
import { connectCommands, liveCode } from "@/lib/connect";
import { EVENT_NAME } from "@/lib/event";
import Link from "next/link";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, atLeast } from "@/lib/authz";
import { PageHeader } from "@/components/ui";
import { workspaceModels, customEndpoint } from "@/lib/workspace-models";
import { helpUrl, inboundEmailUrl, supportToken } from "@/lib/support";
import { PLANS, limitsOn, planOf, runsToday, stripeOn } from "@/lib/plans";
import { BetaSwitch } from "@/components/beta";
import { ThemePicker } from "@/components/theme-picker";
import { EnvImport } from "@/components/env-import";
import { decrypt, decryptJson, mask } from "@/lib/crypto";
import * as A from "../actions";
import { DEFAULT_GATE, SEVERITIES } from "@/lib/rules";
import { HOSTED } from "@/lib/sandbox";
import { Tokens } from "@/components/tokens";

const TABS = [["you", "You"], ["general", "General"], ["team", "Team & roles"], ["rules", "Merge rules"], ["guardrails", "Guardrails"], ["models", "Models & keys"], ["repos", "Repositories"], ["support", "Support"], ["billing", "Billing"], ["integrations", "Integrations"], ["connections", "Agent tools (MCP)"], ["archived", "Archived"]] as const;

/** Event mode keeps Settings to what a hackathon team uses; the other tabs still open by URL. */
const LEAN_TABS: string[] = ["you", "general", "team", "models", "repos"];

export default async function Settings({ params, searchParams }: { params: Promise<{ ws: string }>; searchParams: Promise<{ tab?: string; connect?: string }> }) {
  const { ws: slug } = await params;
  const { tab = "general", connect } = await searchParams;
  const { ws, role, user } = await requireMember(slug);
  const admin = atLeast(role, "admin");

  return (
    <div>
      <PageHeader title="Settings" sub={admin ? ws.name : "Only admins can change settings"} />
      <div className="max-w-5xl mx-auto p-4 md:p-6 md:grid md:grid-cols-[180px_1fr] gap-6">
        <nav className="flex md:flex-col gap-1 overflow-x-auto mb-4 md:mb-0">
          {TABS.filter(([id]) => !EVENT_NAME || LEAN_TABS.includes(id)).map(([id, label]) => (
            <Link key={id} href={`?tab=${id}`} className={`h-8 px-2.5 rounded-md text-[13px] flex items-center whitespace-nowrap ${tab === id ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{label}</Link>
          ))}
        </nav>
        {tab === "you" ? <div className="space-y-4 min-w-0"><You slug={slug} userId={user.id} wsId={ws.id} connect={connect} /></div> :
        <fieldset disabled={!admin} className="space-y-4 min-w-0">
          {tab === "general" && <General slug={slug} ws={ws} me={user.id} />}
          {tab === "team" && <Team slug={slug} wsId={ws.id} me={user.id} ownerId={ws.ownerId} joinCode={ws.joinCode} joinRole={ws.joinRole} />}
          {tab === "rules" && <Rules slug={slug} ws={ws} />}
          {tab === "guardrails" && <Guardrails slug={slug} ws={ws} />}
          {tab === "models" && <Models slug={slug} wsId={ws.id} />}
          {tab === "repos" && <Repos slug={slug} wsId={ws.id} />}
          {tab === "support" && <SupportSettings slug={slug} ws={ws} />}
          {tab === "billing" && <Billing slug={slug} ws={ws} />}
          {tab === "integrations" && <Integrations slug={slug} wsId={ws.id} />}
          {tab === "connections" && <Connections slug={slug} wsId={ws.id} />}
          {tab === "archived" && <Archived slug={slug} wsId={ws.id} prefix={ws.taskPrefix} />}
        </fieldset>}
      </div>
    </div>
  );
}

const Section = ({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) => (
  <section className="card p-4 md:p-5">
    <h2 className="font-medium">{title}</h2>
    {sub && <p className="text-[12px] text-muted mt-0.5 mb-3 leading-relaxed">{sub}</p>}
    <div className={sub ? "" : "mt-3"}>{children}</div>
  </section>
);
const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block space-y-1"><span className="label">{label}</span>{children}</label>
);

async function General({ slug, ws, me }: { slug: string; ws: typeof t.workspaces.$inferSelect; me: string }) {
  const choices = await workspaceModels(ws.id);
  const owner = !ws.ownerId || ws.ownerId === me;
  return (
    <>
    <Section title="Picture" sub="Shown next to the workspace name. PNG, JPG, GIF or WebP, up to 256 KB.">
      <form action={A.saveAvatar.bind(null, slug)} className="flex flex-wrap items-center gap-3">
        {ws.avatar
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={ws.avatar} alt="Workspace picture" className="h-12 w-12 rounded-lg object-cover" />
          : <span className="h-12 w-12 rounded-lg bg-raised grid place-items-center text-lg font-semibold">{ws.name.slice(0, 1).toUpperCase()}</span>}
        <label className="sr-only" htmlFor="avatar">Workspace picture</label>
        <input id="avatar" name="avatar" type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="text-[13px]" />
        <button className="btn-secondary h-8">Upload</button>
        {ws.avatar && <button name="remove" value="on" className="btn-ghost h-8 text-danger">Remove</button>}
      </form>
    </Section>
    <Section title="Workspace">
      <form action={A.saveGeneral.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
        <Field label="Name"><input name="name" defaultValue={ws.name} className="input" /></Field>
        <Field label="Task key prefix"><input name="prefix" defaultValue={ws.taskPrefix} className="input font-mono uppercase" /></Field>
        <Field label="Default model">
          <select name="model" defaultValue={ws.defaultModel} className="input">
            {[...(choices.some((m) => m.id === ws.defaultModel) ? [] : [{ id: ws.defaultModel, label: ws.defaultModel }]), ...choices].map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </Field>
        <div className="sm:col-span-2"><button className="btn-primary">Save</button></div>
      </form>
      <div className="mt-4 text-[12px] text-muted">Workspace ID <code className="font-mono text-text select-all">{ws.id}</code> <span className="text-faint">· used when connecting MCP clients and the API</span></div>
    </Section>
    <Section title={ws.archived ? "Archived" : "Archive workspace"} sub={ws.archived ? "Hidden from everyone's workspace list. Nothing was deleted." : "Hide this workspace from everyone's list. Nothing is deleted, and you can bring it back any time."}>
      {owner ? (
        <form action={A.archiveWorkspace.bind(null, slug, !ws.archived)}>
          <button className={ws.archived ? "btn-primary" : "btn-secondary text-danger"}>{ws.archived ? "Unarchive workspace" : "Archive workspace"}</button>
        </form>
      ) : <p className="text-[13px] text-muted">Only the workspace owner can archive it.</p>}
    </Section>
    </>
  );
}

async function Team({ slug, wsId, me, ownerId, joinCode, joinRole }: { slug: string; wsId: string; me: string; ownerId: string | null; joinCode: string | null; joinRole: string }) {
  const appUrl = process.env.APP_URL ?? process.env.AUTH_URL ?? "http://localhost:3000";
  const rows = await db.select({ m: t.members, u: t.users }).from(t.members).innerJoin(t.users, eq(t.members.userId, t.users.id)).where(eq(t.members.workspaceId, wsId));
  return (
    <>
      <Section title="Roles and disciplines" sub="Builders propose changes and see previews but can't merge. Approvers also review and merge. Admins also manage settings, keys and integrations. The owner is always an admin and is the only one who can archive the workspace. The discipline decides which of the planner's questions land with each person.">
        <div className="divide-y divide-line">
          {rows.map(({ m, u }) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="flex-1 min-w-40"><span className="block truncate">{u.name}{u.id === me && <span className="text-faint"> (you)</span>}{u.id === ownerId && <span className="chip ml-2 h-5">Owner</span>}</span><span className="block text-[12px] text-faint truncate">{u.email}</span></span>
              <div className="flex gap-1 rounded-md border border-line p-0.5">
                {(["product", "design", "engineering"] as const).map((d) => (
                  <form key={d} action={A.setDiscipline.bind(null, slug, u.id, d)}>
                    <button className={`h-6 px-2 rounded text-[12px] capitalize ${m.discipline === d ? "bg-raised text-text" : "text-muted hover:text-text"}`}>{d}</button>
                  </form>
                ))}
              </div>
              {u.id !== me && u.id !== ownerId && <form action={A.removeMember.bind(null, slug, u.id)}><button className="text-[12px] text-faint hover:text-danger px-1">Remove</button></form>}
              <div className="flex gap-1">
                {(["builder", "approver", "admin"] as const).map((r) => (
                  <form key={r} action={A.setRole.bind(null, slug, u.id, r)}>
                    <button className={`h-7 px-2 rounded-md text-[12px] capitalize ${m.role === r ? "bg-accent/15 text-accent" : "text-muted hover:text-text"}`}>{r}</button>
                  </form>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Section>
      <Section title="Team join link" sub="Share one link with your team. Anyone who opens it and signs in joins this workspace, and gets push access to the repo on GitHub (they accept GitHub's emailed invitation). Turn it off once everyone's in.">
        {joinCode ? (
          <div className="space-y-2">
            <CopyField value={`${appUrl}/join/${joinCode}`} label="Team join link" />
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
              <span>People who join become <b className="text-text capitalize">{joinRole}s</b>.</span>
              <form action={A.setJoinLink.bind(null, slug)}><input type="hidden" name="role" value={joinRole} /><button className="btn-ghost h-7">New link</button></form>
              <form action={A.setJoinLink.bind(null, slug)}><input type="hidden" name="on" value="off" /><button className="btn-ghost h-7 text-danger">Turn off</button></form>
            </div>
          </div>
        ) : (
          <form action={A.setJoinLink.bind(null, slug)} className="flex flex-wrap gap-2">
            <label htmlFor="join-role" className="sr-only">Role for people who join</label>
            <select id="join-role" name="role" defaultValue="approver" className="input w-auto">
              <option value="approver">Join as approvers (can merge)</option><option value="builder">Join as builders</option><option value="admin">Join as admins</option>
            </select>
            <button className="btn-primary h-9">Create join link</button>
          </form>
        )}
      </Section>
      <Section title="Invite" sub="Use an email or a GitHub @username. They join this workspace the first time they sign in. GitHub teammates also get push access to the repo.">
        <form action={A.invite.bind(null, slug)} className="flex flex-wrap gap-2">
          <label htmlFor="invite-who" className="sr-only">Email or GitHub username</label>
          <input id="invite-who" name="email" required placeholder="teammate@school.edu or @username" className="input flex-1 min-w-48" />
          <select name="role" className="input w-auto"><option value="builder">Builder</option><option value="approver">Approver</option><option value="admin">Admin</option></select>
          <select name="discipline" className="input w-auto" defaultValue="engineering"><option value="product">Product</option><option value="design">Design</option><option value="engineering">Engineering</option></select>
          <button className="btn-primary h-9">Invite</button>
        </form>
      </Section>
    </>
  );
}

async function You({ slug, userId, wsId, connect }: { slug: string; userId: string; wsId: string; connect?: string }) {
  const live = connect ? await liveCode(connect) : null;
  const cmd = live && live.userId === userId ? connectCommands(live.code) : null;
  const tokens = await db.select().from(t.apiTokens).where(and(eq(t.apiTokens.userId, userId), eq(t.apiTokens.workspaceId, wsId)));
  const [me] = await db.select({ prefs: t.users.prefs }).from(t.users).where(eq(t.users.id, userId));
  const creds = await db.select({ provider: t.userCredentials.provider, createdAt: t.userCredentials.createdAt }).from(t.userCredentials).where(eq(t.userCredentials.userId, userId));
  const has = (p: string) => creds.find((c) => c.provider === p);
  const row = (provider: "claude" | "codex", title: string, sub: string, how: React.ReactNode, placeholder: string, multiline = false) => (
    <Section title={title} sub={sub}>
      {has(provider) ? (
        <div className="flex items-center gap-3">
          <span className="chip text-ok border-ok/30">Connected</span>
          <span className="text-[12px] text-faint flex-1">since {has(provider)!.createdAt.toISOString().slice(0, 10)}</span>
          <form action={A.deleteUserCredential.bind(null, slug, provider)}><button className="btn-ghost h-7 text-danger">Disconnect</button></form>
        </div>
      ) : (
        <form action={A.saveUserCredential.bind(null, slug)} className="space-y-2">
          <div className="text-[12.5px] text-muted leading-relaxed">{how}</div>
          <input type="hidden" name="provider" value={provider} />
          {multiline ? <textarea name="secret" rows={4} required placeholder={placeholder} className="input h-auto py-2 font-mono text-[12px]" />
            : <input name="secret" type="password" required placeholder={placeholder} className="input font-mono" autoComplete="off" />}
          <button className="btn-primary">Connect</button>
        </form>
      )}
    </Section>
  );
  return (
    <>
      <Section title="Connect your laptop" sub="Run one command on your own computer. It finds Claude Code or Codex, signs you in, and links your Claude or ChatGPT plan, so every task you start runs on your own subscription. Teammates each connect their own.">
        {cmd ? (
          <div className="space-y-3">
            <div><div className="label mb-1">macOS or Linux (Terminal)</div><CopyField value={cmd.mac} label="Command for macOS or Linux" /></div>
            <div><div className="label mb-1">Windows (PowerShell)</div><CopyField value={cmd.windows} label="Command for Windows" /></div>
            <p className="text-[12px] text-faint">Works once, for 15 minutes. Only the agents&apos; sign-in tokens leave your laptop. When it says Connected, refresh this page.</p>
          </div>
        ) : (
          <form action={A.newConnectCommand.bind(null, slug)} className="flex flex-wrap items-center gap-3">
            <button className="btn-primary h-9">Get my connect command</button>
            <span className="text-[12px] text-muted">{has("claude") || has("codex") ? `Connected: ${[has("claude") && "Claude", has("codex") && "Codex"].filter(Boolean).join(" and ")}. Run it again any time to refresh.` : "Nothing connected yet."}</span>
          </form>
        )}
      </Section>
      {row("claude", "Your Claude plan", "Runs you start with a Claude Code model use your own Claude subscription instead of the workspace key. It takes precedence for your own runs only.",
        <>On your own computer, with Claude Code installed, run <code className="font-mono text-text">claude setup-token</code> and finish signing in. Paste the token it prints here, never in a chat. Setup tokens don&apos;t refresh: if yours expires, disconnect and connect a new one.</>,
        "sk-ant-oat01-…")}
      {row("codex", "Your ChatGPT plan (Codex)", "Runs you start with a Codex model use your own ChatGPT subscription instead of the workspace OpenAI key.",
        <>On your own computer, run <code className="font-mono text-text">codex login</code> and sign in with ChatGPT (on a machine with no browser, use <code className="font-mono text-text">codex login --device-auth</code>). Then paste the whole contents of <code className="font-mono text-text">~/.codex/auth.json</code> here. Plexus keeps it up to date as Codex refreshes the login.</>,
        '{ "tokens": { … } }', true)}
      <p className="text-[12px] text-faint">Stored encrypted. Only used inside your task&apos;s sandbox, for runs you started. Use of your subscription is subject to your provider&apos;s terms.</p>
      <Section title="Review follow-ups" sub="When the review agent finds something to fix on a task you started, send its findings straight back to the builder. It stops after two automatic rounds so a person always takes it from there.">
        <form action={A.saveMyPrefs.bind(null, slug)} className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" name="autoFollowUps" defaultChecked={!!me?.prefs?.autoFollowUps} /> Send actionable follow-ups automatically</label>
          <button className="btn-secondary h-8">Save</button>
        </form>
      </Section>
      <Section title="Appearance" sub="Theme is saved on this device. Board options follow your account.">
        <ThemePicker />
        <form action={A.saveAppearance.bind(null, slug)} className="mt-4 space-y-2 text-[13px]">
          <label className="flex items-center gap-2"><input type="checkbox" name="taskIcons" defaultChecked={!!me?.prefs?.taskIcons} /> Task icons on cards and list rows</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="sizeBadges" defaultChecked={me?.prefs?.sizeBadges !== false} /> Size badges (S, M, L, XL) on cards</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="cardActivity" defaultChecked={me?.prefs?.cardActivity !== false} /> Last activity on cards</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="flatColumns" defaultChecked={!!me?.prefs?.flatColumns} /> Flat board columns (no fill or border)</label>
          <label className="flex items-center gap-2">Density
            <select name="density" defaultValue={me?.prefs?.density ?? "standard"} className="input h-8 w-auto"><option value="standard">Standard</option><option value="compact">Compact</option></select>
          </label>
          <button className="btn-secondary h-8">Save appearance</button>
        </form>
      </Section>
      <Section title="Beta" sub="Try features before they're finished.">
        <BetaSwitch />
      </Section>
      <Section title="Connect an MCP client" sub="Let Claude Desktop, Cursor or any MCP client create tasks, ask about the code and use team memory in this workspace. Each token acts as you.">
        <Tokens ws={slug} appUrl={process.env.APP_URL ?? ""} tokens={tokens.map((x) => ({ id: x.id, name: x.name, expiresAt: x.expiresAt?.toISOString() ?? null, lastUsedAt: x.lastUsedAt?.toISOString() ?? null }))} />
      </Section>
    </>
  );
}

async function membersOf(wsId: string) {
  const rows = await db.select({ id: t.users.id, name: t.users.name, email: t.users.email }).from(t.members).innerJoin(t.users, eq(t.members.userId, t.users.id)).where(eq(t.members.workspaceId, wsId));
  return rows.map((r) => ({ id: r.id, name: r.name ?? r.email ?? "Teammate" }));
}

async function Guardrails({ slug, ws }: { slug: string; ws: typeof t.workspaces.$inferSelect }) {
  const r = ws.rules ?? {};
  const people = await membersOf(ws.id);
  const caps = [[0, "No cap"], [500_000, "500k tokens"], [2_000_000, "2M tokens"], [5_000_000, "5M tokens"], [20_000_000, "20M tokens"]] as const;
  return (
    <Section title="Guardrails" sub="Limits on what agents can do and spend, for every task in this workspace.">
      <form action={A.saveGuardrails.bind(null, slug)} className="space-y-5">
        <Field label="Spend cap per task">
          <select name="tokenCap" defaultValue={String(r.tokenCap ?? 0)} className="input">
            {caps.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <p className="text-[12px] text-faint -mt-3">Counts input and output tokens across all of a task&apos;s agent runs. When it&apos;s reached, the agent stops and says so.</p>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="readOnlyShell" defaultChecked={r.readOnlyShell !== false} className="mt-1" />
          <span>Let read-only agents run shell commands<span className="block text-[12px] text-faint">Planner, reviewer and Ask agents. Off: they can only read, list and search files. Setup and builders always can.</span></span></label>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="prApproval" value="builder" defaultChecked={(r.prApproval ?? []).includes("builder")} className="mt-1" />
          <span>Builders request a pull request; an approver opens it<span className="block text-[12px] text-faint">Requests show up in approvers&apos; inbox.</span></span></label>
        <details className="-mt-2 ml-6" open={!!r.prApprovalPeople?.length}>
          <summary className="text-[12px] text-accent cursor-pointer">Also ask these people to request instead of opening</summary>
          <div className="mt-2 flex flex-wrap gap-3">
            {people.map((p) => <label key={p.id} className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" name="prApprovalPeople" value={p.id} defaultChecked={(r.prApprovalPeople ?? []).includes(p.id)} />{p.name}</label>)}
          </div>
        </details>
        <fieldset className="space-y-1.5">
          <legend className="label mb-1">Agent commits are signed by</legend>
          <label className="flex items-center gap-2 text-[13px]"><input type="radio" name="commitAs" value="launcher" defaultChecked={r.commitAs !== "agent"} />The person who opens the PR, with the agent as co-author</label>
          <label className="flex items-center gap-2 text-[13px]"><input type="radio" name="commitAs" value="agent" defaultChecked={r.commitAs === "agent"} />The Plexus agent</label>
        </fieldset>
        <button className="btn-primary">Save guardrails</button>
      </form>
    </Section>
  );
}

/** Popular remote MCP servers. Those with a URL can be added in one click; the rest need the URL from the provider's docs. */
const MCP_TEMPLATES: { name: string; url?: string; what: string; auth: string }[] = [
  { name: "sentry", url: "https://mcp.sentry.dev/mcp", what: "Errors, issues and releases", auth: "Authorization: Bearer <Sentry token>" },
  { name: "posthog", url: "https://mcp.posthog.com/mcp", what: "Analytics, feature flags, session replays", auth: "Authorization: Bearer <personal API key>" },
  { name: "stripe", url: "https://mcp.stripe.com", what: "Payments, customers, subscriptions", auth: "Authorization: Bearer <restricted key>" },
  { name: "figma", url: "https://mcp.figma.com/mcp", what: "Designs, components and comments", auth: "per Figma's MCP docs" },
  { name: "linear", url: "https://mcp.linear.app/mcp", what: "Issues and projects", auth: "Authorization: Bearer <API key>" },
  { name: "notion", url: "https://mcp.notion.com/mcp", what: "Pages and databases", auth: "per Notion's MCP docs" },
  { name: "datadog", what: "Metrics, monitors, logs", auth: "per Datadog's MCP docs" },
  { name: "grafana", what: "Dashboards, alerts, data sources", auth: "per Grafana's MCP docs" },
  { name: "slack", what: "Read channels and post messages", auth: "per Slack's MCP docs" },
  { name: "brandfetch", what: "Logos, colours and brand data for a domain", auth: "per Brandfetch's docs" },
];

async function Connections({ slug, wsId }: { slug: string; wsId: string }) {
  const rows = await db.select().from(t.mcpServers).where(eq(t.mcpServers.workspaceId, wsId));
  return (
    <>
      <Section title="Tools agents can use" sub="Remote MCP servers Claude Code and Codex agents can call while they plan, build, review and answer, like reading errors from Sentry or a spec from Notion. Shared by everyone in this workspace. The built-in agent doesn't use them yet.">
        <div className="divide-y divide-line">
          {rows.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 py-2">
              <code className="font-mono text-[13px] text-accent w-28">{r.name}</code>
              <span className="flex-1 min-w-40 font-mono text-[12px] text-muted truncate">{r.url}</span>
              <span className="text-[12px] text-faint">{r.headersEnc ? "with auth header" : "no auth"}</span>
              <form action={A.toggleMcp.bind(null, slug, r.id)}><button className="btn-ghost h-7">{r.enabled ? "Turn off" : "Turn on"}</button></form>
              <form action={A.deleteMcp.bind(null, slug, r.id)}><button className="btn-ghost h-7 text-danger">Remove</button></form>
            </div>
          ))}
          {!rows.length && <p className="text-[13px] text-muted py-2">No tools connected yet.</p>}
        </div>
      </Section>
      <Section title="Add a server" sub="Use the provider's remote MCP URL. Many need an API key sent as a header: check the provider's MCP docs for the exact header.">
        <form action={A.saveMcp.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
          <Field label="Name (letters, digits, dashes)"><input name="name" required placeholder="sentry" className="input font-mono" /></Field>
          <Field label="URL"><input name="url" required type="url" placeholder="https://…/mcp" className="input font-mono" /></Field>
          <Field label="Header name (optional)"><input name="headerName" placeholder="Authorization" className="input font-mono" /></Field>
          <Field label="Header value (optional, stored encrypted)"><input name="headerValue" type="password" autoComplete="off" placeholder="Bearer …" className="input font-mono" /></Field>
          <div className="sm:col-span-2"><button className="btn-primary">Add server</button></div>
        </form>
        <div className="mt-5 label mb-2">Popular apps</div>
        <div className="grid sm:grid-cols-2 gap-2">
          {MCP_TEMPLATES.map((m) => {
            const added = rows.some((r) => r.name === m.name);
            return (
              <div key={m.name} className="rounded-lg border border-line p-3 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium capitalize">{m.name}</div>
                  <div className="text-[12px] text-muted">{m.what}</div>
                  <div className="text-[11px] text-faint font-mono truncate" title={m.auth}>{m.auth}</div>
                </div>
                {added ? <span className="chip h-6 text-ok">Added</span>
                  : m.url ? (
                    <form action={A.saveMcp.bind(null, slug)}>
                      <input type="hidden" name="name" value={m.name} /><input type="hidden" name="url" value={m.url} />
                      <button className="btn-secondary h-7 text-[12px]">Add</button>
                    </form>
                  ) : <span className="text-[11px] text-faint">URL from their docs</span>}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-[12px] text-faint">After adding one, save its key by adding the server again with the same name and the header filled in. Servers that only support browser sign-in (OAuth) can&apos;t be used by agents yet.</p>
      </Section>
    </>
  );
}

async function Archived({ slug, wsId, prefix }: { slug: string; wsId: string; prefix: string }) {
  const rows = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, wsId), eq(t.tasks.archived, true)));
  return (
    <Section title="Archived tasks" sub="Hidden from the board. Open one and choose Unarchive from its menu to bring it back.">
      {rows.length ? (
        <div className="divide-y divide-line">
          {rows.map((r) => <Link key={r.id} href={`/w/${slug}/t/${r.number}`} className="flex gap-3 py-2 text-[13px] hover:text-accent"><span className="font-mono text-faint w-16">{prefix}-{r.number}</span><span className="truncate">{r.title}</span></Link>)}
        </div>
      ) : <p className="text-[13px] text-muted">Nothing archived.</p>}
    </Section>
  );
}

async function Rules({ slug, ws }: { slug: string; ws: typeof t.workspaces.$inferSelect }) {
  const g = ws.rules?.reviewGate ?? DEFAULT_GATE;
  const people = await membersOf(ws.id);
  const skills = await db.select({ name: t.skills.name }).from(t.skills).where(eq(t.skills.workspaceId, ws.id));
  return (
    <Section title="Require a passing review before merging" sub="When on, Merge stays locked for the chosen roles until the review agent's latest pass has no findings at a blocking severity. Findings below the line still show on the Review tab.">
      <form action={A.saveRules.bind(null, slug)} className="space-y-4">
        <div>
          <div className="label mb-1.5">Applies to</div>
          <div className="flex flex-wrap gap-3">
            {(["builder", "approver", "admin"] as const).map((r) => (
              <label key={r} className="flex items-center gap-1.5 text-[13px] capitalize"><input type="checkbox" name="roles" value={r} defaultChecked={g.roles.includes(r)} />{r}s</label>
            ))}
          </div>
          <details className="mt-2" open={!!g.people?.length}>
            <summary className="text-[12px] text-accent cursor-pointer">And these people, whatever their role</summary>
            <div className="mt-2 flex flex-wrap gap-3">
              {people.map((p) => <label key={p.id} className="flex items-center gap-1.5 text-[13px]"><input type="checkbox" name="people" value={p.id} defaultChecked={(g.people ?? []).includes(p.id)} />{p.name}</label>)}
            </div>
          </details>
          <p className="text-[12px] text-faint mt-1">No roles or people ticked turns the rule off.</p>
        </div>
        <div>
          <div className="label mb-1.5">The review fails on any finding rated</div>
          <div className="flex flex-wrap gap-3">
            {SEVERITIES.map((sv) => (
              <label key={sv} className="flex items-center gap-1.5 text-[13px] capitalize"><input type="checkbox" name="block" value={sv} defaultChecked={g.block.includes(sv)} />{sv}</label>
            ))}
          </div>
        </div>
        <label className="flex items-start gap-2 text-[13px]"><input type="checkbox" name="fresh" defaultChecked={g.freshPerBuild} className="mt-1" />
          <span>Require a fresh review after every build<span className="block text-[12px] text-faint">A review of an earlier build no longer counts once agents change the code again.</span></span></label>
        <Field label="Review checklist (optional)">
          <select name="skill" defaultValue={g.skill ?? ""} className="input">
            <option value="">The built-in reviewer</option>
            {skills.map((sk) => <option key={sk.name} value={sk.name}>/{sk.name}</option>)}
          </select>
        </Field>
        <p className="text-[12px] text-faint -mt-2">Pick a team skill (for example one named <code className="font-mono">security-review</code>) and the reviewer grades every change against it.</p>
        <button className="btn-primary">Save rules</button>
      </form>
    </Section>
  );
}

async function Models({ slug, wsId }: { slug: string; wsId: string }) {
  const all = await db.select().from(t.modelKeys).where(eq(t.modelKeys.workspaceId, wsId));
  const keys = all.filter((k) => ["anthropic", "openai", "openrouter"].includes(k.provider));
  const cc = all.find((k) => k.provider === "claude-endpoint");
  const ccCfg = cc ? decryptJson<ClaudeEndpoint>(cc.keyEnc, { mode: "gateway" }) : null;
  const ep = await customEndpoint(wsId);
  return (
    <>
    <Section title="Bring your own keys" sub="Agents call models with your keys. No markup. Keys are encrypted at rest and never shown again. Use any OpenRouter model as openrouter:vendor/model.">
      <div className="divide-y divide-line mb-4">
        {keys.length ? keys.map((k) => (
          <div key={k.id} className="flex items-center gap-3 py-2">
            <span className="capitalize w-28">{k.provider}</span>
            <span className="font-mono text-[12px] text-faint flex-1">{mask(decrypt(k.keyEnc))}</span>
            <form action={A.deleteModelKey.bind(null, slug, k.provider)}><button className="btn-ghost h-7 text-danger">Remove</button></form>
          </div>
        )) : <p className="text-[13px] text-muted py-2">No keys yet. Until you add one, pick &quot;Offline demo model&quot; to try the flow.</p>}
      </div>
      <form action={A.saveModelKey.bind(null, slug)} className="flex flex-wrap gap-2">
        <select name="provider" className="input w-auto"><option value="anthropic">Anthropic</option><option value="openai">OpenAI</option><option value="openrouter">OpenRouter</option></select>
        <input name="key" type="password" required placeholder="sk-…" autoComplete="off" className="input flex-1 min-w-48 font-mono" />
        <button className="btn-primary h-9">Save key</button>
      </form>
    </Section>
    <Section title="How Claude Code connects" sub="By default Claude Code agents use each person's own Claude plan (Settings → You), then the workspace Anthropic key above. Route them through your own gateway or Amazon Bedrock instead, so prompts and code stay inside your cloud account.">
      {ccCfg && (
        <div className="mb-3 flex items-center gap-3 text-[13px]">
          <span className="chip">{ccCfg.mode === "bedrock" ? `Amazon Bedrock · ${ccCfg.region}` : `Gateway · ${ccCfg.baseUrl}`}</span>
          {ccCfg.model && <code className="font-mono text-[12px] text-faint">{ccCfg.model}</code>}
          <form action={A.deleteModelKey.bind(null, slug, "claude-endpoint")}><button className="btn-ghost h-7 text-danger">Remove</button></form>
        </div>
      )}
      <form action={A.saveClaudeEndpoint.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
        <Field label="Route through">
          <select name="mode" defaultValue={ccCfg?.mode ?? "gateway"} className="input">
            <option value="gateway">An Anthropic-compatible gateway (LiteLLM, a proxy, a custom endpoint)</option>
            <option value="bedrock">Amazon Bedrock</option>
          </select>
        </Field>
        <Field label="Model id (optional; required for Bedrock, e.g. a Bedrock inference profile)"><input name="model" defaultValue={ccCfg?.model} placeholder="us.anthropic.claude-sonnet-…" className="input font-mono" /></Field>
        <Field label="Gateway base URL"><input name="baseUrl" defaultValue={ccCfg?.baseUrl} placeholder="https://llm.yourcompany.com" className="input font-mono" /></Field>
        <Field label="Gateway key (stored encrypted)"><input name="authToken" type="password" autoComplete="off" placeholder={ccCfg?.mode === "gateway" ? "(saved — leave blank to keep)" : ""} className="input font-mono" /></Field>
        <Field label="Bedrock region"><input name="region" defaultValue={ccCfg?.region} placeholder="us-east-1" className="input font-mono" /></Field>
        <Field label="Bedrock API key or AWS access key id"><input name="awsKeyId" type="password" autoComplete="off" placeholder={ccCfg?.mode === "bedrock" ? "(saved — leave blank to keep)" : ""} className="input font-mono" /></Field>
        <Field label="AWS secret access key (not needed with a Bedrock API key)"><input name="awsSecret" type="password" autoComplete="off" className="input font-mono" /></Field>
        <div className="sm:col-span-2"><button className="btn-primary">Save connection</button></div>
      </form>
    </Section>
      <Section title="Your own model" sub="Point the built-in agent at any OpenAI-compatible endpoint: an open-weight model on vLLM or Ollama, Together, Fireworks, or your company's gateway. Its models then appear in every model picker as your endpoint. Agents call it from the server, so it must be reachable from the internet (or from your own runner). Evals, training data and Auto routing are on the Your model page.">
        {ep && (
          <div className="mb-3 flex flex-wrap items-center gap-3 text-[13px]">
            <code className="font-mono text-[12px]">{ep.baseUrl}</code>
            {ep.models.map((m) => <span key={m} className="chip font-mono">custom:{m}</span>)}
            <form action={A.deleteModelKey.bind(null, slug, "custom")}><button className="btn-ghost h-7 text-danger">Remove</button></form>
          </div>
        )}
        <form action={A.saveCustomEndpoint.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
          <Field label="Base URL (ending in /v1)"><input name="baseUrl" required type="url" defaultValue={ep?.baseUrl} placeholder="https://models.yourcompany.com/v1" className="input font-mono" /></Field>
          <Field label="API key (optional, stored encrypted)"><input name="key" type="password" autoComplete="off" placeholder={ep?.key ? "(saved — leave blank to keep)" : ""} className="input font-mono" /></Field>
          <div className="sm:col-span-2"><Field label="Model names, one per line (as the endpoint expects them)"><textarea name="models" rows={2} required defaultValue={ep?.models.join("\n")} placeholder={"qwen3-coder-30b\nllama-4-maverick"} className="textarea font-mono text-[12px]" /></Field></div>
          <div className="sm:col-span-2 flex flex-wrap items-center gap-3"><button className="btn-primary">Save endpoint</button><a href={`/w/${slug}/model`} className="text-[13px] text-muted hover:text-text">Evals, training data and routing →</a></div>
        </form>
      </Section>
    </>
  );
}

type ClaudeEndpoint = { mode: "gateway" | "bedrock"; baseUrl?: string; authToken?: string; region?: string; awsKeyId?: string; awsSecret?: string; model?: string };

async function Repos({ slug, wsId }: { slug: string; wsId: string }) {
  const repos = await db.select().from(t.repos).where(eq(t.repos.workspaceId, wsId));
  const form = (r?: typeof repos[number]) => {
    const env = r ? Object.keys(decryptJson<Record<string, string>>(r.envEnc, {})) : [];
    return (
      <form action={A.saveRepo.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
        {r && <input type="hidden" name="id" value={r.id} />}
        <Field label="Repository"><input name="fullName" required defaultValue={r ? (r.provider && r.provider !== "github" ? `${r.provider}:${r.fullName}` : r.fullName) : ""} placeholder="owner/name · gitlab:group/project · bitbucket:ws/repo" className="input font-mono" /></Field>
        <Field label="Base branch"><input name="branch" defaultValue={r?.defaultBranch ?? "main"} className="input font-mono" /></Field>
        <Field label="Setup command"><input name="setup" defaultValue={r?.setupScript ?? "npm install"} className="input font-mono" /></Field>
        <Field label="Test command"><input name="test" defaultValue={r?.testCommand} placeholder="npm test" className="input font-mono" /></Field>
        <Field label="Preview command (uses $PORT; blank = no preview)"><input name="dev" defaultValue={r?.devCommand ?? "npm run dev -- --port $PORT --hostname 0.0.0.0"} className="input font-mono" /></Field>
        {HOSTED ? <input type="hidden" name="image" value={r?.image ?? "node:22-bookworm"} />
          : <Field label="Sandbox image (Docker driver)"><input name="image" defaultValue={r?.image ?? "node:22-bookworm"} className="input font-mono" /></Field>}
        <Field label="Preview data">
          <select name="data" defaultValue={r?.previewData ?? "sample"} className="input"><option value="sample">Sample data (recommended)</option><option value="real">My real data (env vars)</option></select>
        </Field>
        <Field label="Port in container"><input name="port" defaultValue={r?.previewPort ?? 3000} className="input font-mono" /></Field>
        <div className="sm:col-span-2">
          <Field label={`Environment variables (KEY=value per line)${env.length ? ` · saved: ${env.join(", ")}` : ""}`}>
            <textarea id={`env-${r?.id ?? "new"}`} name="env" rows={3} defaultValue={env.length ? "(unchanged)" : ""} placeholder="DATABASE_URL=…" className="textarea font-mono text-[12px]" />
          </Field>
          <div className="mt-1 flex gap-3 text-[12px] text-faint"><EnvImport target={`env-${r?.id ?? "new"}`} /><span>Encrypted at rest. Replacing the box replaces all saved values.</span></div>
        </div>
        <div className="sm:col-span-2">
          <Field label="Services started before the preview (name: command per line)">
            <textarea name="services" rows={2} defaultValue={(r?.services ?? []).map((x) => `${x.name}: ${x.command}`).join("\n")} placeholder="api: npm run api" className="textarea font-mono text-[12px]" />
          </Field>
        </div>
        <div className="sm:col-span-2">
          <Field label="Agent instructions (every agent on this repo gets these)">
            <textarea name="agentInstructions" rows={3} defaultValue={r?.agentInstructions} placeholder={"e.g. Use pnpm, not npm. Never edit files under legacy/. UI copy is British English."} className="textarea text-[13px]" />
          </Field>
        </div>
        <Field label="Reference repos, one per line (read-only, checked out next to the code)">
          <textarea name="referenceRepos" rows={2} defaultValue={(r?.referenceRepos ?? []).join("\n")} placeholder={"acme/design-system\ngitlab:acme/api"} className="textarea font-mono text-[12px]" />
        </Field>
        <Field label="Tools for read-only agents (plan, review, Ask; blank = default)">
          <input name="readOnlyTools" defaultValue={r?.readOnlyTools} placeholder="Read Glob Grep Bash(git log:*)" className="input font-mono" />
        </Field>
        <Field label="Sandbox size">
          <select name="sandboxSize" defaultValue={r?.sandboxSize ?? "standard"} className="input"><option value="standard">Standard (2 vCPU)</option><option value="large">Large (4 vCPU, for heavy builds)</option></select>
        </Field>
        <div />
        <Field label={`Preview password${r?.previewPasswordHash ? " · set" : ""}`}>
          <input name="previewPassword" type="password" autoComplete="new-password" placeholder={r?.previewPasswordHash ? "Leave blank to keep it" : "Optional"} className="input" />
        </Field>
        <div className="flex flex-col justify-end gap-1.5 pb-1 text-[13px]">
          {r?.previewPasswordHash && <label className="flex items-center gap-2"><input type="checkbox" name="removePassword" />Remove the password</label>}
          <label className="flex items-center gap-2"><input type="checkbox" name="prLinks" defaultChecked={r?.previewLinksOnPr ?? true} />Post preview links on pull requests</label>
        </div>
        <p className="sm:col-span-2 text-[12px] text-faint -mt-1">Preview links are hard to guess but public. With a password, every preview of this repo asks for it first. QA captures still work.</p>
        <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
          <button className="btn-primary">{r ? "Save" : "Connect and run setup"}</button>
          {r && <span className="text-[12px] text-muted">Environment: <span className={r.setupStatus === "ready" ? "text-ok" : "text-warn"}>{r.setupStatus}</span></span>}
          {r && r.snapshotStatus !== "none" && <span className="text-[12px] text-muted">Snapshot: <span className={r.snapshotStatus === "ready" && r.snapshotOf === r.setupScript ? "text-ok" : "text-warn"}>{r.snapshotStatus === "ready" && r.snapshotOf !== r.setupScript ? "out of date (setup changed)" : r.snapshotStatus}</span>{r.snapshotAt && ` · built ${r.snapshotAt.toISOString().slice(0, 16).replace("T", " ")} UTC`}</span>}
        </div>
      </form>
    );
  };
  return (
    <>
      {repos.map((r) => <div key={r.id} className="space-y-4"><Section title={r.fullName.replace(/^local:/, "local · ")}>{form(r)}</Section><RepoSandboxes slug={slug} repo={r} /></div>)}
      <Section title="Connect a repository" sub={`GitHub owner/name (sign in with GitHub for private repos and PRs), gitlab:group/project or bitbucket:workspace/repo (add the access token under Integrations first)${HOSTED ? "" : ", or local:/absolute/path for a demo folder"}. A setup agent then surveys it and a verifier replays the setup from scratch.`}>{form()}</Section>
    </>
  );
}

/** The repo's sandboxes: the snapshot new ones start from, and every task sandbox running or paused on it. */
async function RepoSandboxes({ slug, repo }: { slug: string; repo: typeof t.repos.$inferSelect }) {
  const tasks = await db.select().from(t.tasks).where(eq(t.tasks.repoId, repo.id));
  const [ws] = await db.select({ prefix: t.workspaces.taskPrefix }).from(t.workspaces).where(eq(t.workspaces.id, repo.workspaceId));
  const running = tasks.filter((x) => x.sandboxId && x.kind === "change");
  const paused = tasks.filter((x) => x.pausedSnapshotId);
  const ask = tasks.find((x) => x.kind === "ask" && x.sandboxId);
  const stale = repo.snapshotStatus === "ready" && repo.snapshotOf !== repo.setupScript;
  return (
    <Section title="Sandboxes" sub="The snapshot every new sandbox starts from, the always-on sandbox that answers Ask, and each task's sandbox.">
      <div className="grid sm:grid-cols-3 gap-3 text-[13px]">
        <div className="rounded-lg border border-line p-3">
          <div className="label mb-1">Snapshot</div>
          <div className={repo.snapshotStatus === "ready" && !stale ? "text-ok" : "text-warn"}>{stale ? "Out of date" : repo.snapshotStatus === "none" ? "Not built yet" : repo.snapshotStatus}</div>
          {repo.snapshotAt && <div className="text-[12px] text-faint">built {repo.snapshotAt.toISOString().slice(0, 16).replace("T", " ")} UTC</div>}
          <form action={A.rebuildRepoSnapshot.bind(null, slug, repo.id)} className="mt-2"><button className="btn-secondary h-7 text-[12px]">Rebuild</button></form>
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="label mb-1">Ask sandbox</div>
          <div className={ask ? "text-ok" : "text-muted"}>{ask ? "Up" : "Starts on the next question"}</div>
          <div className="text-[12px] text-faint">Kept on {repo.defaultBranch} and refreshed before each answer.</div>
          {ask && <form action={A.replaceAskSandbox.bind(null, slug, repo.id)} className="mt-2"><button className="btn-secondary h-7 text-[12px]">Replace</button></form>}
        </div>
        <div className="rounded-lg border border-line p-3">
          <div className="label mb-1">Task sandboxes</div>
          <div>{running.length} running · {paused.length} paused</div>
          <div className="text-[12px] text-faint">Idle ones pause after 30 minutes and resume with their work.</div>
        </div>
      </div>
      {!!(running.length + paused.length) && (
        <div className="mt-3 divide-y divide-line">
          {[...running, ...paused].map((x) => (
            <div key={x.id} className="flex flex-wrap items-center gap-3 py-2 text-[13px]">
              <Link href={`/w/${slug}/t/${x.number}`} className="font-mono text-[12px] text-accent w-20">{ws?.prefix}-{x.number}</Link>
              <span className="flex-1 truncate">{x.title}</span>
              <span className={`chip h-5 ${x.sandboxId ? "text-ok" : "text-muted"}`}>{x.sandboxId ? "running" : "paused"}</span>
              <form action={A.stopTaskSandbox.bind(null, slug, x.id)}><button className="text-[12px] text-faint hover:text-danger">Remove</button></form>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

async function Integrations({ slug, wsId }: { slug: string; wsId: string }) {
  const rows = await db.select().from(t.integrations).where(eq(t.integrations.workspaceId, wsId));
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const cfg = (k: string) => rows.find((r) => r.kind === k);
  const card = (kind: string, title: string, sub: string, fields: [string, string][]) => {
    const r = cfg(kind);
    return (
      <Section key={kind} title={title} sub={sub}>
        {r && <div className="mb-3 text-[12px]"><span className="label">Webhook URL</span><code className="block mt-1 font-mono break-all text-accent">{base}/api/hooks/{kind}/{r.inboundToken}</code></div>}
        <form action={A.saveIntegration.bind(null, slug)} className="grid sm:grid-cols-2 gap-3">
          <input type="hidden" name="kind" value={kind} />
          {fields.map(([name, label]) => <Field key={name} label={label}><input name={name} type={/secret|token/i.test(name) ? "password" : "text"} autoComplete="off" className="input font-mono" placeholder={r ? "(saved — leave blank to keep)" : ""} /></Field>)}
          <div className="sm:col-span-2 flex gap-2">
            <button className="btn-primary">{r ? "Update" : "Connect"}</button>
            {r && <button formAction={A.removeIntegration.bind(null, slug, kind)} className="btn-ghost text-danger">Disconnect</button>}
          </div>
        </form>
      </Section>
    );
  };
  return (
    <>
      {card("slack", "Slack", "Mention the bot with a request and a task starts; it replies in the thread with the link. Start with \u201cask\u201d or end with a question mark and it answers from the code in the thread instead. Create a Slack app with the app_mentions:read and chat:write scopes and point Event Subscriptions at the webhook URL.",
        [["signingSecret", "Signing secret"], ["botToken", "Bot token (xoxb-…)"]])}
      {card("linear", "Linear", "New Linear issues become tasks (optionally only those with a label), and mentioning @plexus in a comment starts a task about that issue. In Linear, add a webhook to the URL below for Issues and Comments. Add an API key so Plexus can reply in the comment thread.", [["webhookSecret", "Webhook signing secret"], ["label", "Only with label (optional)"], ["accessToken", "Linear API key (for replies, optional)"]])}
      {card("jira", "Jira", "New Jira issues become tasks. The webhook URL contains its own secret, so keep it private.", [])}
      {card("gitlab", "GitLab", "Build in GitLab.com projects and turn new issues into tasks. For repos, create a project or group access token with the api and write_repository scopes (Developer role or above), then add the repo as gitlab:group/project. For issues, add a webhook to the URL below with \u201cIssues events\u201d and a secret token.",
        [["accessToken", "Access token (glpat-…)"], ["webhookSecret", "Webhook secret token (optional)"], ["label", "Only issues with label (optional)"]])}
      {card("bitbucket", "Bitbucket", "Build in Bitbucket Cloud repos. Create a repository or workspace access token with Repositories: Write and Pull requests: Write, then add the repo as bitbucket:workspace/repo. Merge requests are opened and merged with this token.",
        [["accessToken", "Access token"]])}
      {card("telegram", "Telegram", "Message the bot a change you want (or use /task in a group) and a task starts; it replies with the link. Create a bot with @BotFather and paste its token: Plexus sets up the webhook for you.",
        [["botToken", "Bot token"]])}
      {card("teams", "Microsoft Teams", "@mention Plexus in a channel and a task starts; it replies in the thread. In Teams, create an outgoing webhook (Apps → Manage your apps → Create an outgoing webhook) pointing at the URL below, then paste the security token it shows.",
        [["webhookSecret", "Security token"]])}
    </>
  );
}

async function SupportSettings({ slug, ws }: { slug: string; ws: typeof t.workspaces.$inferSelect }) {
  const token = await supportToken(ws);
  const help = helpUrl(token), inbound = inboundEmailUrl(token);
  const api = `${help.replace("/help/", "/api/support/")}/tickets`;
  const integ = await db.select().from(t.integrations).where(eq(t.integrations.workspaceId, ws.id));
  const email = integ.find((i) => i.kind === "email");
  const emailCfg = email ? decryptJson<{ resendKey?: string; from?: string }>(email.configEnc, {}) : {};
  const slack = integ.find((i) => i.kind === "slack");
  const slackCfg = slack ? decryptJson<{ supportChannel?: string }>(slack.configEnc, {}) : null;
  const code = (s: string) => <code className="block font-mono text-[12px] bg-raised border border-line rounded-lg px-3 py-2 break-all select-all">{s}</code>;
  return (
    <>
      <Section title="Help page" sub="Customers ask a question or report a problem here, and get a private link to follow the conversation. Link to it from your app or site, or embed it.">
        <div className="space-y-2">
          {code(help)}
          <div className="label pt-2">Embed it in your app</div>
          {code(`<iframe src="${help}" style="width:100%;height:640px;border:0" title="Support"></iframe>`)}
          <div className="label pt-2">Or post from your own form (JSON: subject, body, name, email, org)</div>
          {code(`POST ${api}`)}
        </div>
      </Section>
      <Section title="Support email" sub="Forward your support address to Plexus with your email provider's inbound webhook (Postmark, Resend, Mailgun or SendGrid inbound parse). New emails open tickets; replies with [SUP-n] in the subject join the ticket.">
        {code(inbound)}
        <form action={A.saveSupportSettings.bind(null, slug)} className="grid sm:grid-cols-2 gap-3 mt-4">
          <Field label="Reply from (an address on a domain verified in Resend)"><input name="from" defaultValue={emailCfg.from} placeholder="Acme Support <support@acme.com>" className="input" /></Field>
          <Field label="Resend API key (stored encrypted)"><input name="resendKey" type="password" autoComplete="off" placeholder={emailCfg.resendKey ? "(saved — leave blank to keep)" : "re_…"} className="input font-mono" /></Field>
          {slackCfg && <Field label="Slack support channel ID: messages there become tickets"><input name="supportChannel" defaultValue={slackCfg.supportChannel} placeholder="C0123456789" className="input font-mono" /></Field>}
          <div className="sm:col-span-2 flex items-center gap-3"><button className="btn-primary">Save</button>
            <span className="text-[12px] text-faint">{emailCfg.resendKey && emailCfg.from ? "Replies to email tickets go out by email." : "Until this is set, replies to email tickets are saved on the ticket but not emailed."}</span></div>
        </form>
        {!slackCfg && <p className="text-[12px] text-muted mt-3">Connect Slack under Integrations to turn a support channel into tickets.</p>}
      </Section>
      <Section title="How tickets are handled" sub="Nothing reaches a customer until someone on your team sends it.">
        <ol className="list-decimal pl-5 text-[13px] text-muted space-y-1 leading-relaxed">
          <li>Triage sorts each ticket and checks product memory. If a verified answer fits, a reply is drafted from it.</li>
          <li>If not, an agent investigates in a read-only copy of your code and drafts a reply plus a report for engineering.</li>
          <li>A bug escalates to a task in one click, with the reproduction attached.</li>
          <li>When the fix merges, replies are drafted for every linked ticket, and memory learns what changed.</li>
        </ol>
      </Section>
    </>
  );
}

async function Billing({ slug, ws }: { slug: string; ws: typeof t.workspaces.$inferSelect }) {
  const plan = planOf(ws.plan);
  const used = await runsToday(ws.id);
  const p = PLANS[plan];
  return (
    <Section title="Plan and billing" sub="Your plan sets how many agent runs the workspace can start each day on the hosted service. Self-hosted deployments have no limits.">
      <div className="grid sm:grid-cols-3 gap-2 mb-4">
        <div className="rounded-lg bg-raised border border-line p-3"><div className="text-[11px] text-faint">Plan</div><div className="text-[18px] font-medium mt-0.5">{p.label}</div></div>
        <div className="rounded-lg bg-raised border border-line p-3"><div className="text-[11px] text-faint">Agent runs today</div><div className="text-[18px] font-medium mt-0.5">{used}{limitsOn() ? ` / ${p.runsPerDay}` : ""}</div></div>
        <div className="rounded-lg bg-raised border border-line p-3"><div className="text-[11px] text-faint">{ws.planRenewsAt ? "Renews" : "Limits"}</div><div className="text-[14px] mt-1">{ws.planRenewsAt ? ws.planRenewsAt.toDateString() : limitsOn() ? "Reset at midnight UTC" : "None on this deployment"}</div></div>
      </div>
      {stripeOn() ? (
        <div className="flex flex-wrap gap-2">
          {plan === "free" && <form action={`/api/w/${slug}/billing?to=checkout`} method="post"><button className="btn-primary">Upgrade to Pro · {PLANS.pro.price}</button></form>}
          {ws.stripeCustomerId && <form action={`/api/w/${slug}/billing?to=portal`} method="post"><button className="btn-ghost">Manage billing and invoices</button></form>}
        </div>
      ) : <p className="text-[13px] text-muted">Billing isn&apos;t set up on this deployment. The owner sets STRIPE_SECRET_KEY, STRIPE_PRICE_PRO and STRIPE_WEBHOOK_SECRET.</p>}
    </Section>
  );
}
