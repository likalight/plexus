import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { decryptJson } from "./crypto";
import { githubToken, openPr, commentOnPr, mergePr } from "./github";

/**
 * Where a repository lives. GitHub uses the signed-in person's own token; GitLab and Bitbucket use a
 * workspace access token saved in Settings → Integrations, so changes are opened by that token's user.
 */
export type Host = "github" | "gitlab" | "bitbucket";
export const HOSTS: Host[] = ["github", "gitlab", "bitbucket"];

type HostCfg = { accessToken?: string };

const enc = encodeURIComponent;
const GITLAB = "https://gitlab.com";
const domainOf = (host: Host) => (host === "gitlab" ? "gitlab.com" : host === "bitbucket" ? "bitbucket.org" : "github.com");
const userOf = (host: Host) => (host === "gitlab" ? "oauth2" : host === "bitbucket" ? "x-token-auth" : "x-access-token");

/** Parse what someone typed: "owner/name", "gitlab:group/sub/project" or "bitbucket:workspace/repo". */
export function parseRepoInput(raw: string): { host: Host; fullName: string } | null {
  const s = raw.trim().replace(/^https?:\/\/(www\.)?/, "").replace(/\.git$/, "").replace(/\/+$/, "");
  let m = /^(gitlab|bitbucket):([\w.-]+(?:\/[\w.-]+)+)$/.exec(s);
  if (m) return { host: m[1] as Host, fullName: m[2] };
  m = /^gitlab\.com\/([\w.-]+(?:\/[\w.-]+)+)$/.exec(s);
  if (m) return { host: "gitlab", fullName: m[1] };
  m = /^bitbucket\.org\/([\w.-]+\/[\w.-]+)$/.exec(s);
  if (m) return { host: "bitbucket", fullName: m[1] };
  m = /^(?:github\.com\/)?([\w.-]+\/[\w.-]+)$/.exec(s);
  if (m) return { host: "github", fullName: m[1] };
  return null;
}

export const hostLabel = (h: string) => (h === "gitlab" ? "GitLab" : h === "bitbucket" ? "Bitbucket" : "GitHub");
export const changeWord = (h: string) => (h === "gitlab" ? "merge request" : "pull request");

async function hostCfg(workspaceId: string, host: Host): Promise<HostCfg> {
  if (host === "github") return {};
  const [i] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, workspaceId), eq(t.integrations.kind, host)));
  return i ? decryptJson<HostCfg>(i.configEnc, {}) : {};
}

/** A repo's git remote, with or without credentials. */
export type Remote = { host: Host; fullName: string; domain: string; user: string };
export function remoteFor(repo: { provider?: string | null; fullName: string }): Remote {
  const host = (HOSTS.includes(repo.provider as Host) ? repo.provider : "github") as Host;
  return { host, fullName: repo.fullName, domain: domainOf(host), user: userOf(host) };
}
export const plainUrl = (r: Pick<Remote, "domain" | "fullName">) => `https://${r.domain}/${r.fullName}.git`;
export const authUrl = (r: Pick<Remote, "domain" | "fullName" | "user">, token: string | null) =>
  `https://${token ? `${r.user}:${token}@` : ""}${r.domain}/${r.fullName}.git`;
/** For shell scripts that pass the token in $GH_TOKEN rather than on the command line. */
export const shellUrl = (r: Pick<Remote, "domain" | "fullName" | "user">) => `https://\${GH_TOKEN:+${r.user}:$GH_TOKEN@}${r.domain}/${r.fullName}.git`;

/** The token used to clone and push: the person's own GitHub sign-in, or the workspace's GitLab/Bitbucket token. */
export async function repoToken(repo: { provider: string; workspaceId: string }, userId: string | null | undefined): Promise<string | null> {
  if (repo.provider === "gitlab" || repo.provider === "bitbucket") return (await hostCfg(repo.workspaceId, repo.provider)).accessToken ?? null;
  return userId ? githubToken(userId) : null;
}

export function missingTokenHint(provider: string) {
  return provider === "github" ? "Sign in with GitHub to open pull requests"
    : `Add a ${hostLabel(provider)} access token in Settings → Integrations first`;
}

async function api(url: string, token: string, init: RequestInit = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json", ...(init.headers ?? {}) } });
  const text = await r.text();
  let j: Record<string, unknown> = {};
  try { j = text ? JSON.parse(text) : {}; } catch { /* not JSON */ }
  if (!r.ok) {
    const msg = (j.message ?? (j.error as { message?: string })?.message ?? text.slice(0, 200)) as unknown;
    throw new Error(`${r.status} ${typeof msg === "string" ? msg : JSON.stringify(msg)}`);
  }
  return j;
}

type Repo = { provider: string; fullName: string; workspaceId: string };

/** Open (or reuse) a pull request / merge request. */
export async function openChange(repo: Repo, token: string, head: string, base: string, title: string, body: string): Promise<{ number: number; url: string }> {
  if (repo.provider === "gitlab") {
    const b = GITLAB;
    const p = `${b}/api/v4/projects/${enc(repo.fullName)}/merge_requests`;
    const open = await api(`${p}?state=opened&source_branch=${enc(head)}`, token) as unknown as { iid: number; web_url: string }[];
    if (Array.isArray(open) && open[0]) return { number: open[0].iid, url: open[0].web_url };
    const mr = await api(p, token, { method: "POST", body: JSON.stringify({ source_branch: head, target_branch: base, title, description: body, remove_source_branch: true }) });
    return { number: Number(mr.iid), url: String(mr.web_url) };
  }
  if (repo.provider === "bitbucket") {
    const p = `https://api.bitbucket.org/2.0/repositories/${repo.fullName}/pullrequests`;
    const open = await api(`${p}?state=OPEN&q=${enc(`source.branch.name="${head}"`)}`, token) as { values?: { id: number; links: { html: { href: string } } }[] };
    if (open.values?.[0]) return { number: open.values[0].id, url: open.values[0].links.html.href };
    const pr = await api(p, token, { method: "POST", body: JSON.stringify({ title, description: body, source: { branch: { name: head } }, destination: { branch: { name: base } }, close_source_branch: true }) });
    return { number: Number(pr.id), url: String((pr.links as { html: { href: string } }).html.href) };
  }
  const pr = await openPr(token, repo.fullName, head, base, title, body);
  return { number: pr.number, url: pr.html_url };
}

export async function commentOnChange(repo: Repo, token: string, number: number, body: string) {
  if (repo.provider === "gitlab") {
    const b = GITLAB;
    await api(`${b}/api/v4/projects/${enc(repo.fullName)}/merge_requests/${number}/notes`, token, { method: "POST", body: JSON.stringify({ body }) });
    return;
  }
  if (repo.provider === "bitbucket") {
    await api(`https://api.bitbucket.org/2.0/repositories/${repo.fullName}/pullrequests/${number}/comments`, token, { method: "POST", body: JSON.stringify({ content: { raw: body } }) });
    return;
  }
  await commentOnPr(token, repo.fullName, number, body);
}

/** Merge it. Each host still enforces its own branch protection, approvals and pipelines. */
export async function mergeChange(repo: Repo, token: string, number: number): Promise<{ sha: string }> {
  if (repo.provider === "gitlab") {
    const b = GITLAB;
    const m = await api(`${b}/api/v4/projects/${enc(repo.fullName)}/merge_requests/${number}/merge`, token, { method: "PUT", body: "{}" });
    return { sha: String(m.merge_commit_sha ?? m.squash_commit_sha ?? m.sha ?? "") };
  }
  if (repo.provider === "bitbucket") {
    const m = await api(`https://api.bitbucket.org/2.0/repositories/${repo.fullName}/pullrequests/${number}/merge`, token, { method: "POST", body: JSON.stringify({ merge_strategy: "squash" }) });
    return { sha: String((m.merge_commit as { hash?: string })?.hash ?? "") };
  }
  const m = await mergePr(token, repo.fullName, number);
  return { sha: m.sha };
}

/** Check a GitLab/Bitbucket token can see the repo, and read its default branch. */
export async function checkRepo(repo: Repo, token: string): Promise<{ defaultBranch: string }> {
  if (repo.provider === "gitlab") {
    const b = GITLAB;
    const p = await api(`${b}/api/v4/projects/${enc(repo.fullName)}`, token);
    return { defaultBranch: String(p.default_branch ?? "main") };
  }
  if (repo.provider === "bitbucket") {
    const p = await api(`https://api.bitbucket.org/2.0/repositories/${repo.fullName}`, token);
    return { defaultBranch: String((p.mainbranch as { name?: string })?.name ?? "main") };
  }
  return { defaultBranch: "main" };
}
