"use server";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireUser, HttpError } from "@/lib/authz";
import { encrypt, encryptJson } from "@/lib/crypto";
import { createSetupTask } from "@/lib/tasks";
import { audit } from "@/lib/audit";
import { HOSTED } from "@/lib/sandbox";
import { createRepo, ensureNotEmpty, githubToken, listUserRepos } from "@/lib/github";

export async function myRepos() {
  const u = await requireUser();
  const token = await githubToken(u.id);
  if (!token) return null;
  try { return await listUserRepos(token); } catch { return null; }
}

export async function finishOnboarding(input: {
  role: string; workspace: string; repo: string; branch: string; previewData: "sample" | "real";
  env: string; model: string; provider?: string; key?: string;
  /** Start a fresh GitHub repo instead of connecting an existing one (hackathon projects start from scratch). */
  newRepo?: { name: string; private: boolean };
}) {
  const user = await requireUser();
  if (input.newRepo) {
    const token = await githubToken(user.id);
    if (!token) throw new HttpError(400, "Sign in with GitHub to create a repo.");
    const name = input.newRepo.name.trim().replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100);
    if (!name) throw new HttpError(400, "Give the new repo a name.");
    try {
      const r = await createRepo(token, name, input.newRepo.private, `Built with Plexus${input.workspace.trim() ? ` by ${input.workspace.trim()}` : ""}`);
      input = { ...input, repo: r.fullName, branch: r.defaultBranch };
    } catch (e) {
      const m = (e as Error).message;
      throw new HttpError(400, /already exists/i.test(m) ? `You already have a repo called ${name}. Pick another name, or connect that one instead.` : `GitHub couldn't create the repo: ${m}`);
    }
  } else if (!input.repo.trim().startsWith("local:")) {
    // An empty repo has no branch to build on: give it a first commit, and use its real default branch.
    const token = await githubToken(user.id);
    const fixed = token ? await ensureNotEmpty(token, input.repo.trim()) : null;
    if (fixed) input = { ...input, branch: fixed.defaultBranch };
  }
  const name = input.workspace.trim().slice(0, 60) || `${user.name ?? "My"}'s workspace`;
  if (!/^(local:\/.+|[\w.-]+\/[\w.-]+)$/.test(input.repo.trim())) throw new HttpError(400, "Use owner/name, or local:/absolute/path");
  if (HOSTED && input.repo.trim().startsWith("local:")) throw new HttpError(400, "Use a GitHub repository (owner/name). Local folders only work when you run Plexus yourself.");

  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "workspace";
  let slug = base;
  for (let i = 2; (await db.select({ id: t.workspaces.id }).from(t.workspaces).where(eq(t.workspaces.slug, slug))).length; i++) slug = `${base}-${i}`;
  const prefix = (name.replace(/[^A-Za-z]/g, "").slice(0, 4) || "TDM").toUpperCase();

  const env: Record<string, string> = {};
  for (const l of input.env.split("\n")) { const m = /^\s*([A-Za-z_]\w*)\s*=\s*(.*)$/.exec(l); if (m) env[m[1]] = m[2].trim(); }

  const [ws] = await db.insert(t.workspaces).values({ name, slug, taskPrefix: prefix, defaultModel: input.model, ownerId: user.id }).returning();
  const discipline = input.role === "pm" ? "product" : input.role === "designer" ? "design" : "engineering";
  await db.insert(t.members).values({ workspaceId: ws.id, userId: user.id, role: "admin", discipline });
  await db.update(t.users).set({ onboardingRole: input.role, onboardedAt: new Date() }).where(eq(t.users.id, user.id));
  if (input.provider && input.key && input.key.length >= 8) {
    await db.insert(t.modelKeys).values({ workspaceId: ws.id, provider: input.provider, keyEnc: encrypt(input.key.trim()) });
  }
  const local = input.repo.startsWith("local:");
  const [repo] = await db.insert(t.repos).values({
    workspaceId: ws.id, fullName: input.repo.trim(), defaultBranch: input.branch.trim() || "main",
    previewData: input.previewData, envEnc: encryptJson(env),
    // The setup agent replaces these guesses after surveying the repo.
    setupScript: local ? "true" : "npm install",
  }).returning();
  const task = await createSetupTask(ws.id, repo.id, user.id, input.model);
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name ?? user.email ?? "someone", action: "workspace.created", meta: { repo: repo.fullName } });
  redirect(`/w/${slug}/t/${task.number}`);
}
