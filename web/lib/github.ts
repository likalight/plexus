import { Octokit } from "@octokit/rest";
import { eq, and } from "drizzle-orm";
import { db, t } from "@/db";

/** The user's GitHub OAuth token, if they signed in with GitHub. */
export async function githubToken(userId: string): Promise<string | null> {
  const [a] = await db.select().from(t.accounts).where(and(eq(t.accounts.userId, userId), eq(t.accounts.provider, "github")));
  return a?.access_token ?? null;
}

export const gh = (token: string) => new Octokit({ auth: token, userAgent: "plexus-school-project" });

const split = (fullName: string) => { const [owner, repo] = fullName.split("/"); return { owner, repo }; };

export async function openPr(token: string, fullName: string, head: string, base: string, title: string, body: string) {
  const o = gh(token); const r = split(fullName);
  const existing = await o.pulls.list({ ...r, head: `${r.owner}:${head}`, state: "open" });
  if (existing.data[0]) return existing.data[0];
  return (await o.pulls.create({ ...r, head, base, title, body })).data;
}

/** Post a comment on a pull request (used for preview links). */
export async function commentOnPr(token: string, fullName: string, number: number, body: string) {
  const [owner, repo] = fullName.split("/");
  await new Octokit({ auth: token }).issues.createComment({ owner, repo, issue_number: number, body });
}

export async function mergePr(token: string, fullName: string, number: number) {
  // GitHub enforces branch protection, required reviews and CI here.
  return (await gh(token).pulls.merge({ ...split(fullName), pull_number: number, merge_method: "squash" })).data;
}

export async function prState(token: string, fullName: string, number: number) {
  const p = (await gh(token).pulls.get({ ...split(fullName), pull_number: number })).data;
  return p.merged ? "merged" : p.state;
}

export async function listUserRepos(token: string) {
  const r = await gh(token).repos.listForAuthenticatedUser({ per_page: 100, sort: "pushed" });
  return r.data.map((x) => ({ fullName: x.full_name, defaultBranch: x.default_branch, private: x.private }));
}

/** The GitHub login for a user who signed in with GitHub (from their account's numeric id). */
export async function githubLogin(userId: string): Promise<string | null> {
  const [a] = await db.select().from(t.accounts).where(and(eq(t.accounts.userId, userId), eq(t.accounts.provider, "github")));
  if (!a) return null;
  try {
    const r = await new Octokit({ userAgent: "plexus-school-project" }).request("GET /user/{account_id}", { account_id: Number(a.providerAccountId) });
    return (r.data as { login: string }).login;
  } catch { return null; }
}

/**
 * Give a teammate push access, so their own builds can push branches and open PRs.
 * GitHub emails them an invitation to accept. Needs the caller to be an admin of the repo.
 */
export async function addCollaborator(token: string, fullName: string, login: string): Promise<"invited" | "already" | "failed"> {
  try {
    const r = await gh(token).repos.addCollaborator({ ...split(fullName), username: login, permission: "push" });
    return r.status === 201 ? "invited" : "already";
  } catch { return "failed"; }
}

/** A fresh repo for a project that starts today. Initialised with a README so it has a branch to build on. */
export async function createRepo(token: string, name: string, isPrivate: boolean, description?: string) {
  const r = await gh(token).repos.createForAuthenticatedUser({ name, private: isPrivate, auto_init: true, description });
  return { fullName: r.data.full_name, defaultBranch: r.data.default_branch || "main" };
}

/**
 * An existing repo with no commits can't be cloned onto a branch. Give it a first commit (a README),
 * and report the real default branch either way.
 */
export async function ensureNotEmpty(token: string, fullName: string): Promise<{ defaultBranch: string; seeded: boolean } | null> {
  const o = gh(token); const r = split(fullName);
  try {
    const info = (await o.repos.get(r)).data;
    if (info.size > 0) return { defaultBranch: info.default_branch, seeded: false };
    const branches = (await o.repos.listBranches({ ...r, per_page: 1 })).data;
    if (branches.length) return { defaultBranch: info.default_branch, seeded: false };
    await o.repos.createOrUpdateFileContents({ ...r, path: "README.md", message: "Start project",
      content: Buffer.from(`# ${r.repo}\n\nBuilt with Plexus.\n`).toString("base64") });
    return { defaultBranch: (await o.repos.get(r)).data.default_branch || "main", seeded: true };
  } catch { return null; }
}
