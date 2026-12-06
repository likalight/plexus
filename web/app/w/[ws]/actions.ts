"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { createHash, randomBytes } from "node:crypto";
import { db, t } from "@/db";
import { requireMember, HttpError } from "@/lib/authz";
import { decrypt, encrypt, encryptJson, decryptJson } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { HOSTED, supportsSnapshots, destroy as destroySandbox } from "@/lib/sandbox";
import { checkRepo, hostLabel, parseRepoInput, repoToken } from "@/lib/githost";
import { createSetupTask, queueRun } from "@/lib/tasks";
import { PROVIDERS } from "@/lib/llm";
import { nextRun, runAutomation } from "@/lib/automations";
import { SEVERITIES } from "@/lib/rules";
import type { Area, RouteKind, Severity } from "@/db/schema";
import { DEFAULT_BY_KIND, ROUTE_KINDS, isAuto } from "@/lib/routing";
import { isCliModel } from "@/lib/engines";
import { kick } from "@/lib/runner";
import * as S from "@/lib/support";
import { grantRepoAccess } from "@/lib/join";
import { newConnectCode, saveCredential } from "@/lib/connect";

const AREAS: Area[] = ["product", "design", "engineering"];

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const label = (u: { name: string | null; email: string | null }) => u.name ?? u.email ?? "someone";

/* Skills & memory: anyone can read; approvers curate skills, builders can add memory. */
async function _saveSkill(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "approver");
  const name = str(fd, "name").replace(/[^\w.\-]/g, "-").slice(0, 60) || "skill.md";
  const body = String(fd.get("body") ?? "");
  const id = str(fd, "id");
  if (id) await db.update(t.skills).set({ name, bodyMd: body, updatedBy: user.id, updatedAt: new Date() }).where(and(eq(t.skills.id, id), eq(t.skills.workspaceId, ws.id)));
  else await db.insert(t.skills).values({ workspaceId: ws.id, name, bodyMd: body, updatedBy: user.id });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "skill.saved", meta: { name } });
  revalidatePath(`/w/${slug}/skills`);
}
async function _deleteSkill(slug: string, id: string) {
  const { ws } = await requireMember(slug, "approver");
  await db.delete(t.skills).where(and(eq(t.skills.id, id), eq(t.skills.workspaceId, ws.id)));
  revalidatePath(`/w/${slug}/skills`);
}
async function _addMemory(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "builder");
  const title = str(fd, "title"), body = str(fd, "body");
  if (!title || !body) return;
  await db.insert(t.memoryEntries).values({ workspaceId: ws.id, title: title.slice(0, 120), bodyMd: body.slice(0, 4000), createdBy: user.id });
  revalidatePath(`/w/${slug}/memory`);
}
async function _deleteMemory(slug: string, id: string) {
  const { ws } = await requireMember(slug, "approver");
  await db.delete(t.memoryEntries).where(and(eq(t.memoryEntries.id, id), eq(t.memoryEntries.workspaceId, ws.id)));
  revalidatePath(`/w/${slug}/memory`);
}

/* Settings (admin). */
async function _saveGeneral(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const prefix = str(fd, "prefix").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  await db.update(t.workspaces).set({
    name: str(fd, "name") || ws.name, defaultModel: str(fd, "model") || ws.defaultModel, ...(prefix ? { taskPrefix: prefix } : {}),
  }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "workspace.updated" });
  revalidatePath(`/w/${slug}`, "layout");
}

/** Workspace picture: a small image stored inline. */
async function _saveAvatar(slug: string, fd: FormData) {
  const { ws } = await requireMember(slug, "admin");
  if (fd.get("remove") === "on") { await db.update(t.workspaces).set({ avatar: null }).where(eq(t.workspaces.id, ws.id)); revalidatePath(`/w/${slug}`, "layout"); return; }
  const f = fd.get("avatar");
  if (!(f instanceof File) || !f.size) throw new HttpError(400, "Choose an image");
  if (!/^image\/(png|jpeg|gif|webp)$/.test(f.type)) throw new HttpError(400, "Use a PNG, JPG, GIF or WebP image");
  if (f.size > 256 * 1024) throw new HttpError(400, "Use an image under 256 KB");
  const url = `data:${f.type};base64,${Buffer.from(await f.arrayBuffer()).toString("base64")}`;
  await db.update(t.workspaces).set({ avatar: url }).where(eq(t.workspaces.id, ws.id));
  revalidatePath(`/w/${slug}`, "layout");
}

/** Hide the workspace from everyone's list. Nothing is deleted; the owner can bring it back. */
async function _archiveWorkspace(slug: string, archived: boolean) {
  const { ws, user } = await requireMember(slug, "admin");
  if (ws.ownerId && ws.ownerId !== user.id) throw new HttpError(403, "Only the workspace owner can archive it");
  await db.update(t.workspaces).set({ archived }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: archived ? "workspace.archived" : "workspace.unarchived" });
  if (archived) redirect("/");
  revalidatePath(`/w/${slug}`, "layout");
}

async function _saveModelKey(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const provider = str(fd, "provider");
  const key = str(fd, "key");
  if (!(PROVIDERS as readonly string[]).includes(provider) || key.length < 8) throw new HttpError(400, "Pick a provider and paste a key");
  await db.insert(t.modelKeys).values({ workspaceId: ws.id, provider, keyEnc: encrypt(key) })
    .onConflictDoUpdate({ target: [t.modelKeys.workspaceId, t.modelKeys.provider], set: { keyEnc: encrypt(key) } });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "model_key.saved", meta: { provider } });
  revalidatePath(`/w/${slug}/settings`);
}
async function _deleteModelKey(slug: string, provider: string) {
  const { ws } = await requireMember(slug, "admin");
  await db.delete(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, ws.id), eq(t.modelKeys.provider, provider)));
  revalidatePath(`/w/${slug}/settings`);
}

async function _saveRepo(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const id = str(fd, "id");
  const envText = String(fd.get("env") ?? "");
  const env: Record<string, string> = {};
  for (const line of envText.split("\n")) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  const v = {
    fullName: str(fd, "fullName"), defaultBranch: str(fd, "branch") || "main", image: str(fd, "image") || "node:22-bookworm",
    setupScript: str(fd, "setup") || "npm install", devCommand: str(fd, "dev"), testCommand: str(fd, "test"),
    previewPort: Number(str(fd, "port")) || 3000, previewData: str(fd, "data") === "real" ? "real" : "sample",
    hasPreview: !!str(fd, "dev"),
    services: String(fd.get("services") ?? "").split("\n").map((l) => l.match(/^\s*([\w-]+)\s*:\s*(.+)$/)).filter(Boolean)
      .map((m) => ({ name: m![1], command: m![2].trim() })).slice(0, 6),
    previewLinksOnPr: fd.get("prLinks") === "on",
    agentInstructions: String(fd.get("agentInstructions") ?? "").slice(0, 4000),
    sandboxSize: str(fd, "sandboxSize") === "large" ? "large" : "standard",
    referenceRepos: String(fd.get("referenceRepos") ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
      .map((l) => { const p = parseRepoInput(l); return p ? (p.host === "github" ? p.fullName : `${p.host}:${p.fullName}`) : null; })
      .filter((x): x is string => !!x).slice(0, 6),
    readOnlyTools: str(fd, "readOnlyTools").slice(0, 400),
  };
  const pw = str(fd, "previewPassword");
  const pwHash = fd.get("removePassword") === "on" ? null : pw ? createHash("sha256").update(pw).digest("hex") : undefined;
  let provider = "github";
  if (v.fullName.startsWith("local:")) {
    if (!/^local:\/.+$/.test(v.fullName)) throw new HttpError(400, "Use local:/absolute/path");
    if (HOSTED) throw new HttpError(400, "Use a hosted repository. Local folders only work when you run Plexus yourself.");
  } else {
    const parsed = parseRepoInput(v.fullName);
    if (!parsed) throw new HttpError(400, "Use owner/name for GitHub, gitlab:group/project, or bitbucket:workspace/repo");
    provider = parsed.host; v.fullName = parsed.fullName;
    if (provider !== "github" && !id) {
      // Check the workspace token can see it, and pick up its default branch.
      const token = await repoToken({ provider, workspaceId: ws.id }, user.id);
      if (!token) throw new HttpError(400, `Add a ${hostLabel(provider)} access token in Settings → Integrations first`);
      try {
        const info = await checkRepo({ provider, fullName: v.fullName, workspaceId: ws.id }, token);
        if (!str(fd, "branch")) v.defaultBranch = info.defaultBranch;
      } catch (e) { throw new HttpError(400, `${hostLabel(provider)} couldn't find ${v.fullName} with the saved token: ${(e as Error).message}`); }
    }
  }
  if (id) {
    const [cur] = await db.select().from(t.repos).where(and(eq(t.repos.id, id), eq(t.repos.workspaceId, ws.id)));
    // Keep existing env values when the field is left as the masked placeholder.
    const merged = envText.trim() === "(unchanged)" ? decryptJson(cur?.envEnc, {}) : env;
    await db.update(t.repos).set({ ...v, provider, envEnc: encryptJson(merged), ...(pwHash !== undefined ? { previewPasswordHash: pwHash } : {}) }).where(and(eq(t.repos.id, id), eq(t.repos.workspaceId, ws.id)));
  } else {
    const [repo] = await db.insert(t.repos).values({ ...v, provider, workspaceId: ws.id, envEnc: encryptJson(env), previewPasswordHash: pwHash ?? null }).returning();
    await createSetupTask(ws.id, repo.id, user.id, ws.defaultModel);
  }
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: id ? "repo.updated" : "repo.connected", meta: { repo: v.fullName } });
  revalidatePath(`/w/${slug}`, "layout");
}

async function _setRole(slug: string, userId: string, role: "builder" | "approver" | "admin") {
  const { ws, user } = await requireMember(slug, "admin");
  if (userId === user.id && role !== "admin") throw new HttpError(400, "You can't demote yourself");
  if (userId === ws.ownerId && role !== "admin") throw new HttpError(400, "The workspace owner is always an admin");
  await db.update(t.members).set({ role }).where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, userId)));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "member.role", meta: { userId, role } });
  revalidatePath(`/w/${slug}/settings`);
}

async function _invite(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const who = str(fd, "email").trim();
  const role = (["builder", "approver", "admin"].includes(str(fd, "role")) ? str(fd, "role") : "builder") as "builder";
  const discipline = (AREAS.includes(str(fd, "discipline") as Area) ? str(fd, "discipline") : "engineering") as Area;
  let u: typeof t.users.$inferSelect | undefined;
  let email: string | null = null;
  if (who.includes("@") && !who.startsWith("@")) {
    // Invite by email: pre-create the user; they join the first time they sign in with that email.
    email = who.toLowerCase();
    [u] = await db.select().from(t.users).where(eq(t.users.email, email));
    if (!u) [u] = await db.insert(t.users).values({ email, name: email.split("@")[0] }).returning();
  } else {
    // Invite by GitHub username: link their GitHub id now, so they join when they sign in with GitHub.
    const login = who.replace(/^@/, "");
    if (!/^[A-Za-z0-9-]{1,39}$/.test(login)) throw new HttpError(400, "Enter an email or a GitHub username");
    const r = await fetch(`https://api.github.com/users/${login}`, { headers: { "user-agent": "plexus-school-project", accept: "application/vnd.github+json" } });
    if (!r.ok) throw new HttpError(400, `No GitHub user called ${login}`);
    const g = await r.json() as { id: number; login: string; name?: string; avatar_url?: string };
    const [a] = await db.select().from(t.accounts).where(and(eq(t.accounts.provider, "github"), eq(t.accounts.providerAccountId, String(g.id))));
    if (a) [u] = await db.select().from(t.users).where(eq(t.users.id, a.userId));
    if (!u) {
      [u] = await db.insert(t.users).values({ name: g.name || g.login, image: g.avatar_url }).returning();
      await db.insert(t.accounts).values({ userId: u.id, type: "oauth", provider: "github", providerAccountId: String(g.id) });
    }
    email = `@${g.login}`;
  }
  await db.insert(t.members).values({ workspaceId: ws.id, userId: u.id, role, discipline }).onConflictDoNothing();
  // A GitHub teammate also needs push access to the repo, or their builds can't open PRs.
  const collab = email?.startsWith("@") ? await grantRepoAccess(ws.id, u.id, user.id) : null;
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "member.invited", meta: { email, role, repoAccess: collab } });
  revalidatePath(`/w/${slug}/settings`);
}

/** Turn the team join link on (a new secret each time) or off, and pick the role it gives. */
async function _setJoinLink(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const on = str(fd, "on") !== "off";
  const role = (["builder", "approver", "admin"].includes(str(fd, "role")) ? str(fd, "role") : ws.joinRole) as "builder" | "approver" | "admin";
  await db.update(t.workspaces).set({ joinCode: on ? randomBytes(12).toString("base64url") : null, joinRole: role }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: on ? "join_link.created" : "join_link.disabled", meta: { role } });
  revalidatePath(`/w/${slug}/settings`);
}

async function _saveIntegration(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const kind = str(fd, "kind");
  if (!["slack", "linear", "jira", "gitlab", "bitbucket", "telegram", "teams"].includes(kind)) throw new HttpError(400, "Unknown integration");
  // Blank fields keep what was saved before; Disconnect clears everything.
  const [prev] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, kind)));
  const old = decryptJson<Record<string, string | undefined>>(prev?.configEnc, {});
  const pick = (k: string) => str(fd, k) || old[k] || undefined;
  const cfg = { botToken: pick("botToken"), signingSecret: pick("signingSecret"), webhookSecret: pick("webhookSecret"),
    label: fd.has("label") ? str(fd, "label") || undefined : old.label, accessToken: pick("accessToken") };
  await db.insert(t.integrations).values({ workspaceId: ws.id, kind, configEnc: encryptJson(cfg), inboundToken: randomBytes(18).toString("base64url") })
    .onConflictDoUpdate({ target: [t.integrations.workspaceId, t.integrations.kind], set: { configEnc: encryptJson(cfg) } });
  if (kind === "telegram" && cfg.botToken) {
    // Point the bot at Plexus, with a secret Telegram sends back on every update.
    const [row] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, "telegram")));
    const secret = createHash("sha256").update(`${row.inboundToken}:${cfg.botToken}`).digest("hex").slice(0, 48);
    const r = await fetch(`https://api.telegram.org/bot${cfg.botToken}/setWebhook`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: `${process.env.APP_URL}/api/hooks/telegram/${row.inboundToken}`, secret_token: secret, allowed_updates: ["message"] }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!j.ok) throw new HttpError(400, `Telegram didn't accept the bot token${j.description ? `: ${j.description}` : ""}`);
  }
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "integration.saved", meta: { kind } });
  revalidatePath(`/w/${slug}/settings`);
}
async function _removeIntegration(slug: string, kind: string) {
  const { ws } = await requireMember(slug, "admin");
  await db.delete(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, kind)));
  revalidatePath(`/w/${slug}/settings`);
}

async function _removeMember(slug: string, userId: string) {
  const { ws, user } = await requireMember(slug, "admin");
  if (userId === user.id) throw new HttpError(400, "You can't remove yourself");
  if (userId === ws.ownerId) throw new HttpError(400, "The workspace owner can't be removed");
  const admins = await db.select().from(t.members).where(and(eq(t.members.workspaceId, ws.id), eq(t.members.role, "admin")));
  if (admins.length <= 1 && admins[0]?.userId === userId) throw new HttpError(400, "A workspace needs at least one admin");
  await db.delete(t.members).where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, userId)));
  await db.delete(t.taskViewers).where(eq(t.taskViewers.userId, userId));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "member.removed", meta: { userId } });
  revalidatePath(`/w/${slug}/settings`);
}

async function _saveGuardrails(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const cap = Number(str(fd, "tokenCap")) || null;
  const prApproval = fd.getAll("prApproval").map(String).filter((r) => r === "builder") as "builder"[];
  const memberIds = new Set((await db.select({ id: t.members.userId }).from(t.members).where(eq(t.members.workspaceId, ws.id))).map((m) => m.id));
  const prApprovalPeople = fd.getAll("prApprovalPeople").map(String).filter((id) => memberIds.has(id));
  const rules = { ...ws.rules, tokenCap: cap, prApproval, prApprovalPeople, readOnlyShell: fd.get("readOnlyShell") === "on", commitAs: str(fd, "commitAs") === "agent" ? "agent" as const : "launcher" as const };
  await db.update(t.workspaces).set({ rules }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "guardrails.updated", meta: { tokenCap: cap, prApproval, readOnlyShell: rules.readOnlyShell, commitAs: rules.commitAs } });
  revalidatePath(`/w/${slug}/settings`);
}

/** Which plan questions land with a teammate. Admins set anyone's; everyone can set their own. */
async function _setDiscipline(slug: string, userId: string, discipline: Area) {
  const { ws, user, role } = await requireMember(slug);
  if (userId !== user.id && role !== "admin") throw new HttpError(403, "Only admins can change someone else's discipline");
  if (!AREAS.includes(discipline)) throw new HttpError(400, "Unknown discipline");
  await db.update(t.members).set({ discipline }).where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, userId)));
  revalidatePath(`/w/${slug}/settings`);
}

/* Merge rules */

async function _saveRules(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const roles = fd.getAll("roles").map(String).filter((r) => ["builder", "approver", "admin"].includes(r)) as ("builder" | "approver" | "admin")[];
  const block = fd.getAll("block").map(String).filter((s) => SEVERITIES.includes(s as Severity)) as Severity[];
  const skill = str(fd, "skill") || null;
  const memberIds = new Set((await db.select({ id: t.members.userId }).from(t.members).where(eq(t.members.workspaceId, ws.id))).map((m) => m.id));
  const people = fd.getAll("people").map(String).filter((id) => memberIds.has(id));
  const rules = { ...ws.rules, reviewGate: roles.length || people.length ? { roles, people, block, freshPerBuild: fd.get("fresh") === "on", skill } : undefined };
  await db.update(t.workspaces).set({ rules }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "rules.updated", meta: { reviewGate: rules.reviewGate ?? null } });
  revalidatePath(`/w/${slug}/settings`);
}

/* Automations: approvers and admins manage them; anyone can see them. */

async function _saveAutomation(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "approver");
  const name = str(fd, "name"), prompt = str(fd, "prompt");
  if (!name || prompt.length < 10) throw new HttpError(400, "Give the automation a name and a prompt of at least 10 characters");
  const trigger = str(fd, "trigger") === "event" ? "event" : "schedule";
  const every = ["hour", "day", "weekday", "week"].includes(str(fd, "every")) ? str(fd, "every") : "day";
  const atHour = Math.min(23, Math.max(0, Number(str(fd, "atHour")) || 9));
  const weekday = Math.min(6, Math.max(0, Number(str(fd, "weekday")) || 1));
  const tzOffset = Math.max(-720, Math.min(840, Number(str(fd, "tzOffset")) || 0));
  const v = {
    name: name.slice(0, 80), prompt: prompt.slice(0, 4000), trigger, mode: str(fd, "mode") === "task" ? "task" : "plan",
    every: trigger === "schedule" ? every : null, atHour, weekday, tzOffset,
    event: trigger === "event" ? str(fd, "event") : null,
  };
  const next = trigger === "schedule" ? nextRun(v) : null;
  const id = str(fd, "id");
  if (id) await db.update(t.automations).set({ ...v, nextRunAt: next }).where(and(eq(t.automations.id, id), eq(t.automations.workspaceId, ws.id)));
  else await db.insert(t.automations).values({ ...v, workspaceId: ws.id, createdBy: user.id, nextRunAt: next });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: id ? "automation.updated" : "automation.created", meta: { name } });
  revalidatePath(`/w/${slug}/automations`);
}

async function _toggleAutomation(slug: string, id: string) {
  const { ws } = await requireMember(slug, "approver");
  const [a] = await db.select().from(t.automations).where(and(eq(t.automations.id, id), eq(t.automations.workspaceId, ws.id)));
  if (!a) return;
  await db.update(t.automations).set({ enabled: !a.enabled, nextRunAt: !a.enabled && a.trigger === "schedule" ? nextRun(a) : a.nextRunAt }).where(eq(t.automations.id, id));
  revalidatePath(`/w/${slug}/automations`);
}

async function _deleteAutomation(slug: string, id: string) {
  const { ws, user } = await requireMember(slug, "approver");
  await db.delete(t.automations).where(and(eq(t.automations.id, id), eq(t.automations.workspaceId, ws.id)));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "automation.deleted", meta: { id } });
  revalidatePath(`/w/${slug}/automations`);
}

async function _runAutomationNow(slug: string, id: string) {
  const { ws } = await requireMember(slug, "approver");
  const [a] = await db.select().from(t.automations).where(and(eq(t.automations.id, id), eq(t.automations.workspaceId, ws.id)));
  if (!a) throw new HttpError(404, "Automation not found");
  await runAutomation(a);
  revalidatePath(`/w/${slug}/automations`);
}

/* Personal subscriptions: each person's own plan, used for the runs they start. */

async function _saveUserCredential(slug: string, fd: FormData) {
  const { user } = await requireMember(slug);
  await saveCredential(user.id, str(fd, "provider"), str(fd, "secret"));
  revalidatePath(`/w/${slug}/settings`);
}

/** A one-time command for this person's laptop that finds Claude Code / Codex and links their plan. */
async function _newConnectCommand(slug: string) {
  const { user } = await requireMember(slug);
  const code = await newConnectCode(user.id);
  redirect(`/w/${slug}/settings?tab=you&connect=${code}`);
}

async function _deleteUserCredential(slug: string, provider: string) {
  const { user } = await requireMember(slug);
  await db.delete(t.userCredentials).where(and(eq(t.userCredentials.userId, user.id), eq(t.userCredentials.provider, provider)));
  revalidatePath(`/w/${slug}/settings`);
}

/* Agent tools: remote MCP servers Claude Code can call. */

async function _saveMcp(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const name = str(fd, "name").toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 40);
  const url = str(fd, "url");
  if (!name || !/^https:\/\//.test(url)) throw new HttpError(400, "Give the server a name and an https URL");
  const hn = str(fd, "headerName"), hv = str(fd, "headerValue");
  const headersEnc = hn && hv ? encryptJson({ [hn]: hv }) : null;
  await db.insert(t.mcpServers).values({ workspaceId: ws.id, name, url, headersEnc })
    .onConflictDoUpdate({ target: [t.mcpServers.workspaceId, t.mcpServers.name], set: { url, ...(headersEnc ? { headersEnc } : {}) } });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "mcp.added", meta: { name, url } });
  revalidatePath(`/w/${slug}/settings`);
}

async function _toggleMcp(slug: string, id: string) {
  const { ws } = await requireMember(slug, "admin");
  const [m] = await db.select().from(t.mcpServers).where(and(eq(t.mcpServers.id, id), eq(t.mcpServers.workspaceId, ws.id)));
  if (m) await db.update(t.mcpServers).set({ enabled: !m.enabled }).where(eq(t.mcpServers.id, id));
  revalidatePath(`/w/${slug}/settings`);
}

async function _deleteMcp(slug: string, id: string) {
  const { ws, user } = await requireMember(slug, "admin");
  await db.delete(t.mcpServers).where(and(eq(t.mcpServers.id, id), eq(t.mcpServers.workspaceId, ws.id)));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "mcp.removed", meta: { id } });
  revalidatePath(`/w/${slug}/settings`);
}

/* How Claude Code connects: a gateway (Anthropic-compatible base URL) or Amazon Bedrock. */
async function _saveClaudeEndpoint(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const mode = str(fd, "mode") === "bedrock" ? "bedrock" : "gateway";
  const [prev] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, ws.id), eq(t.modelKeys.provider, "claude-endpoint")));
  const old = decryptJson<Record<string, string | undefined>>(prev?.keyEnc, {});
  const keep = (k: string) => str(fd, k) || (old.mode === mode ? old[k] : undefined) || undefined;
  const cfg = mode === "gateway"
    ? { mode, baseUrl: str(fd, "baseUrl"), authToken: keep("authToken"), model: str(fd, "model") || undefined }
    : { mode, region: str(fd, "region"), awsKeyId: keep("awsKeyId"), awsSecret: keep("awsSecret"), model: str(fd, "model") || undefined };
  if (mode === "gateway" && !/^https?:\/\/.+/.test(cfg.baseUrl ?? "")) throw new HttpError(400, "Give the gateway's base URL");
  if (mode === "gateway" && !cfg.authToken) throw new HttpError(400, "Give the gateway key");
  if (mode === "bedrock" && (!/^[a-z]{2}(-[a-z]+)+-\d$/.test(cfg.region ?? "") || !cfg.awsKeyId || !cfg.model)) throw new HttpError(400, "Bedrock needs a region, a key and the model id to use");
  await db.insert(t.modelKeys).values({ workspaceId: ws.id, provider: "claude-endpoint", keyEnc: encryptJson(cfg) })
    .onConflictDoUpdate({ target: [t.modelKeys.workspaceId, t.modelKeys.provider], set: { keyEnc: encryptJson(cfg) } });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "model_key.saved", meta: { provider: "claude-endpoint", mode } });
  revalidatePath(`/w/${slug}/settings`);
}

/* The workspace's own OpenAI-compatible endpoint (beta). Saved as JSON in the "custom" key slot. */
async function _saveCustomEndpoint(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const baseUrl = str(fd, "baseUrl").replace(/\/+$/, "");
  const models = String(fd.get("models") ?? "").split(/[\n,]/).map((m) => m.trim()).filter((m) => /^[\w./:@-]{1,120}$/.test(m)).slice(0, 12);
  if (!/^https?:\/\/.+/.test(baseUrl) || !models.length) throw new HttpError(400, "Give the endpoint's base URL and at least one model name");
  const [prev] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, ws.id), eq(t.modelKeys.provider, "custom")));
  let oldKey: string | undefined;
  try { oldKey = prev ? (JSON.parse(decrypt(prev.keyEnc)) as { key?: string }).key : undefined; } catch { oldKey = undefined; }
  const cfg = { baseUrl, key: str(fd, "key") || oldKey, models };
  await db.insert(t.modelKeys).values({ workspaceId: ws.id, provider: "custom", keyEnc: encrypt(JSON.stringify(cfg)) })
    .onConflictDoUpdate({ target: [t.modelKeys.workspaceId, t.modelKeys.provider], set: { keyEnc: encrypt(JSON.stringify(cfg)) } });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "model_key.saved", meta: { provider: "custom", baseUrl } });
  revalidatePath(`/w/${slug}`, "layout");
}

/* Your model: routing, evals and training data (admin). */
async function _saveRouting(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const own = str(fd, "own"), frontier = str(fd, "frontier");
  if (fd.get("off") === "1") {
    const { routing: _, ...rest } = ws.rules ?? {};
    await db.update(t.workspaces).set({ rules: rest }).where(eq(t.workspaces.id, ws.id));
  } else {
    if (!own || !frontier || isAuto(own) || isAuto(frontier)) throw new HttpError(400, "Pick your model and a frontier model");
    if (own === frontier) throw new HttpError(400, "Pick two different models: routing sends work between them");
    const byKind = Object.fromEntries(ROUTE_KINDS.map((k) => [k.id, str(fd, `k_${k.id}`) === "own" ? "own" : str(fd, `k_${k.id}`) === "frontier" ? "frontier" : DEFAULT_BY_KIND[k.id]])) as Record<RouteKind, "own" | "frontier">;
    await db.update(t.workspaces).set({ rules: { ...ws.rules, routing: { own, frontier, byKind, fallback: fd.get("fallback") === "on" } } }).where(eq(t.workspaces.id, ws.id));
  }
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "routing.saved", meta: { own, frontier } });
  revalidatePath(`/w/${slug}`, "layout");
}

async function _startEval(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  const model = str(fd, "model"), judge = str(fd, "judge");
  if (!model || isAuto(model) || isCliModel(model)) throw new HttpError(400, "Evals replay with the built-in agent: pick an API model or one on your own endpoint");
  if (!judge || isAuto(judge) || isCliModel(judge)) throw new HttpError(400, "Pick an API model to judge the results");
  const ids = fd.getAll("task").map(String).slice(0, 25);
  if (!ids.length) throw new HttpError(400, "Pick at least one past task to replay");
  const tasks = await db.select({ id: t.tasks.id }).from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id)));
  const ok = ids.filter((id) => tasks.some((x) => x.id === id));
  const [ev] = await db.insert(t.evals).values({ workspaceId: ws.id, model, judgeModel: judge, createdBy: user.id }).returning();
  await db.insert(t.evalCases).values(ok.map((taskId) => ({ evalId: ev.id, taskId })));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "eval.started", meta: { model, judge, cases: ok.length } });
  kick();
  redirect(`/w/${slug}/model/evals/${ev.id}`);
}

async function _cancelEval(slug: string, id: string) {
  const { ws } = await requireMember(slug, "admin");
  const [ev] = await db.update(t.evals).set({ status: "cancelled", finishedAt: new Date() }).where(and(eq(t.evals.id, id), eq(t.evals.workspaceId, ws.id))).returning();
  if (ev) await db.update(t.evalCases).set({ status: "cancelled" }).where(and(eq(t.evalCases.evalId, id), eq(t.evalCases.status, "queued")));
  revalidatePath(`/w/${slug}/model`, "layout");
}

async function _deleteEval(slug: string, id: string) {
  const { ws } = await requireMember(slug, "admin");
  await db.delete(t.evals).where(and(eq(t.evals.id, id), eq(t.evals.workspaceId, ws.id)));
  redirect(`/w/${slug}/model`);
}

async function _saveTraceSetting(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  await db.update(t.workspaces).set({ rules: { ...ws.rules, keepTraces: fd.get("keepTraces") === "on" } }).where(eq(t.workspaces.id, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "traces.setting", meta: { keep: fd.get("keepTraces") === "on" } });
  revalidatePath(`/w/${slug}/model`);
}

async function _deleteTraces(slug: string) {
  const { ws, user } = await requireMember(slug, "admin");
  await db.delete(t.traces).where(eq(t.traces.workspaceId, ws.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "traces.deleted" });
  revalidatePath(`/w/${slug}/model`);
}

/* Support (any member). */
async function ticketIn(slug: string, id: string) {
  const { ws, user, role } = await requireMember(slug);
  const [tk] = await db.select().from(t.tickets).where(and(eq(t.tickets.id, id), eq(t.tickets.workspaceId, ws.id)));
  if (!tk) throw new HttpError(404, "Ticket not found");
  return { ws, user, role, tk };
}
async function _createTicket(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug);
  const body = str(fd, "body");
  if (body.length < 3) throw new HttpError(400, "Write what the customer said");
  const tk = await S.createTicket({ workspaceId: ws.id, subject: str(fd, "subject") || body.split("\n")[0].slice(0, 140), body, channel: "web",
    customerName: str(fd, "name") || null, customerEmail: str(fd, "email") || null, customerOrg: str(fd, "org") || null, userId: user.id });
  kick();
  redirect(`/w/${slug}/support?t=${tk.number}`);
}
async function _replyTicket(slug: string, id: string, fd: FormData) {
  const { tk, user } = await ticketIn(slug, id);
  const body = String(fd.get("body") ?? "").trim();
  if (!body) throw new HttpError(400, "Write a reply first");
  if (fd.get("note") === "1") {
    await db.insert(t.ticketMessages).values({ ticketId: tk.id, author: "team", userId: user.id, body: body.slice(0, 20000), internal: true });
  } else {
    try { await S.sendReply(tk, body, user, { solve: fd.get("solve") === "1", saveToMemory: fd.get("saveToMemory") === "on" }); }
    catch (e) { throw new HttpError(502, (e as Error).message); }
  }
  revalidatePath(`/w/${slug}/support`);
}
async function _investigateTicket(slug: string, id: string) {
  const { tk, user } = await ticketIn(slug, id);
  if (tk.status === "investigating") return;
  await S.investigate(tk, user.id);
  kick();
  revalidatePath(`/w/${slug}/support`);
}
async function _escalateTicket(slug: string, id: string) {
  const { tk, user } = await ticketIn(slug, id);
  await S.escalate(tk, user);
  kick();
  revalidatePath(`/w/${slug}/support`);
}
async function _setTicketStatus(slug: string, id: string, status: string) {
  const { tk } = await ticketIn(slug, id);
  if (!["new", "waiting", "solved"].includes(status)) throw new HttpError(400, "Unknown status");
  await db.update(t.tickets).set({ status: status as t.TicketStatus, solvedAt: status === "solved" ? new Date() : null, updatedAt: new Date() }).where(eq(t.tickets.id, tk.id));
  revalidatePath(`/w/${slug}/support`);
}
async function _saveSupportSettings(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug, "admin");
  // Outgoing email (Resend): replies to email tickets go out from this address.
  const from = str(fd, "from"), key = str(fd, "resendKey");
  const [prev] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, "email")));
  const old = prev ? decryptJson<{ resendKey?: string; from?: string }>(prev.configEnc, {}) : {};
  if (from || key || prev) {
    const cfg = { from: from || old.from, resendKey: key || old.resendKey };
    if (prev) await db.update(t.integrations).set({ configEnc: encryptJson(cfg) }).where(eq(t.integrations.id, prev.id));
    else await db.insert(t.integrations).values({ workspaceId: ws.id, kind: "email", configEnc: encryptJson(cfg), inboundToken: randomBytes(16).toString("hex") });
  }
  // Slack support channel: messages there become tickets.
  const ch = str(fd, "supportChannel");
  const [sl] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, "slack")));
  if (sl) await db.update(t.integrations).set({ configEnc: encryptJson({ ...decryptJson<Record<string, unknown>>(sl.configEnc, {}), supportChannel: ch || undefined }) }).where(eq(t.integrations.id, sl.id));
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: label(user), action: "support.settings" });
  revalidatePath(`/w/${slug}/settings`);
}

/* Product memory. */
async function _saveAnswerManual(slug: string, fd: FormData) {
  const { ws, user } = await requireMember(slug);
  const question = str(fd, "question"), answer = str(fd, "answer");
  if (!question || !answer) throw new HttpError(400, "Write the question and the answer");
  const id = str(fd, "id");
  const dependsOn = String(fd.get("dependsOn") ?? "").split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  if (id) {
    await db.update(t.answers).set({ question, answer, dependsOn, status: "verified", verifiedAt: new Date(), note: null, updatedAt: new Date() })
      .where(and(eq(t.answers.id, id), eq(t.answers.workspaceId, ws.id)));
  } else {
    await S.saveAnswer({ workspaceId: ws.id, question, answer, dependsOn, userId: user.id, sources: [{ kind: "manual", label: `Added by ${label(user)}` }] });
  }
  revalidatePath(`/w/${slug}/memory`);
}
async function _recheckAnswerNow(slug: string, id: string) {
  const { ws, user } = await requireMember(slug);
  const [a] = await db.select().from(t.answers).where(and(eq(t.answers.id, id), eq(t.answers.workspaceId, ws.id)));
  if (!a) throw new HttpError(404, "Answer not found");
  await S.recheckAnswer(a, user.id);
  kick();
  revalidatePath(`/w/${slug}/memory`);
}
async function _deleteAnswer(slug: string, id: string) {
  const { ws } = await requireMember(slug, "approver");
  await db.delete(t.answers).where(and(eq(t.answers.id, id), eq(t.answers.workspaceId, ws.id)));
  redirect(`/w/${slug}/memory`);
}
async function _saveAskToMemory(slug: string, messageId: string) {
  const { ws, user } = await requireMember(slug);
  const [m] = await db.select().from(t.messages).where(eq(t.messages.id, messageId));
  const [task] = m ? await db.select().from(t.tasks).where(and(eq(t.tasks.id, m.taskId), eq(t.tasks.workspaceId, ws.id))) : [];
  if (!m || !task || m.author !== "agent") throw new HttpError(404, "Answer not found");
  const sources = ((m.meta?.sources ?? []) as { path: string }[]).map((x) => x.path);
  const short = m.body.replace(/[#*_`>]/g, "").split(/\n\n/)[0].slice(0, 600);
  await S.saveAnswer({ workspaceId: ws.id, question: task.title, answer: short, dependsOn: sources, userId: user.id,
    sources: [{ kind: "ask", label: `Ask: ${task.title}`.slice(0, 120), href: `/w/${slug}/t/${task.number}` }, ...(sources.length ? [{ kind: "code" as const, label: `${sources.length} file${sources.length === 1 ? "" : "s"}` }] : [])] });
  revalidatePath(`/w/${slug}/memory`);
}

async function _saveAppearance(slug: string, fd: FormData) {
  const { user } = await requireMember(slug);
  const [u] = await db.select({ prefs: t.users.prefs }).from(t.users).where(eq(t.users.id, user.id));
  await db.update(t.users).set({ prefs: { ...(u?.prefs ?? {}), taskIcons: fd.get("taskIcons") === "on", sizeBadges: fd.get("sizeBadges") === "on",
    cardActivity: fd.get("cardActivity") === "on", flatColumns: fd.get("flatColumns") === "on", density: str(fd, "density") === "compact" ? "compact" : "standard" } }).where(eq(t.users.id, user.id));
  revalidatePath(`/w/${slug}`, "layout");
}

async function _toggleStar(slug: string, taskId: string) {
  const { ws, user } = await requireMember(slug);
  const [task] = await db.select({ id: t.tasks.id }).from(t.tasks).where(and(eq(t.tasks.id, taskId), eq(t.tasks.workspaceId, ws.id)));
  if (!task) throw new HttpError(404, "Plan not found");
  const del = await db.delete(t.planStars).where(and(eq(t.planStars.userId, user.id), eq(t.planStars.taskId, taskId))).returning();
  if (!del.length) await db.insert(t.planStars).values({ userId: user.id, taskId }).onConflictDoNothing();
  revalidatePath(`/w/${slug}/plans`);
}

/* Repo sandboxes. */
async function _rebuildRepoSnapshot(slug: string, repoId: string) {
  const { ws } = await requireMember(slug, "admin");
  if (!supportsSnapshots()) throw new HttpError(400, "Snapshots need Vercel Sandbox (the hosted runner)");
  const [setup] = await db.select().from(t.tasks).where(and(eq(t.tasks.repoId, repoId), eq(t.tasks.workspaceId, ws.id), eq(t.tasks.kind, "setup")));
  if (!setup) throw new HttpError(400, "Run setup on this repo first");
  await queueRun(setup.id, "snapshot", setup.model ?? ws.defaultModel);
  revalidatePath(`/w/${slug}/settings`);
}
async function _replaceAskSandbox(slug: string, repoId: string) {
  const { ws } = await requireMember(slug, "admin");
  const asks = await db.select().from(t.tasks).where(and(eq(t.tasks.repoId, repoId), eq(t.tasks.workspaceId, ws.id), eq(t.tasks.kind, "ask")));
  for (const h of new Set(asks.map((a) => a.sandboxId).filter(Boolean))) await destroySandbox(h).catch(() => {});
  await db.update(t.tasks).set({ sandboxId: null }).where(and(eq(t.tasks.repoId, repoId), eq(t.tasks.kind, "ask")));
  revalidatePath(`/w/${slug}/settings`);
}
async function _stopTaskSandbox(slug: string, taskId: string) {
  const { ws } = await requireMember(slug, "admin");
  const [task] = await db.select().from(t.tasks).where(and(eq(t.tasks.id, taskId), eq(t.tasks.workspaceId, ws.id)));
  if (!task) throw new HttpError(404, "Task not found");
  await destroySandbox(task.sandboxId).catch(() => {});
  await db.update(t.tasks).set({ sandboxId: null, previewUrl: null, pausedSnapshotId: null }).where(eq(t.tasks.id, taskId));
  revalidatePath(`/w/${slug}/settings`);
}

/* Personal settings that follow the account. */
async function _saveMyPrefs(slug: string, fd: FormData) {
  const { user } = await requireMember(slug);
  const [u] = await db.select({ prefs: t.users.prefs }).from(t.users).where(eq(t.users.id, user.id));
  await db.update(t.users).set({ prefs: { ...(u?.prefs ?? {}), autoFollowUps: fd.get("autoFollowUps") === "on" } }).where(eq(t.users.id, user.id));
  revalidatePath(`/w/${slug}/settings`);
}

/*
 * Every action is exported through guard(): a refusal (HttpError) sends the person back to the page
 * they were on with the reason in ?error=, instead of a crash screen with the message hidden.
 */
async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try { return await fn(); } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    const h = await headers();
    const back = new URL(h.get("referer") ?? "/", "http://x");
    back.searchParams.set("error", e.message.slice(0, 300));
    redirect(`${back.pathname}?${back.searchParams.toString()}`);
  }
}
export async function saveSkill(...a: Parameters<typeof _saveSkill>) { return guard(() => _saveSkill(...a)); }
export async function deleteSkill(...a: Parameters<typeof _deleteSkill>) { return guard(() => _deleteSkill(...a)); }
export async function addMemory(...a: Parameters<typeof _addMemory>) { return guard(() => _addMemory(...a)); }
export async function deleteMemory(...a: Parameters<typeof _deleteMemory>) { return guard(() => _deleteMemory(...a)); }
export async function saveGeneral(...a: Parameters<typeof _saveGeneral>) { return guard(() => _saveGeneral(...a)); }
export async function saveModelKey(...a: Parameters<typeof _saveModelKey>) { return guard(() => _saveModelKey(...a)); }
export async function deleteModelKey(...a: Parameters<typeof _deleteModelKey>) { return guard(() => _deleteModelKey(...a)); }
export async function saveRepo(...a: Parameters<typeof _saveRepo>) { return guard(() => _saveRepo(...a)); }
export async function setRole(...a: Parameters<typeof _setRole>) { return guard(() => _setRole(...a)); }
export async function invite(...a: Parameters<typeof _invite>) { return guard(() => _invite(...a)); }
export async function setJoinLink(...a: Parameters<typeof _setJoinLink>) { return guard(() => _setJoinLink(...a)); }
export async function saveIntegration(...a: Parameters<typeof _saveIntegration>) { return guard(() => _saveIntegration(...a)); }
export async function removeIntegration(...a: Parameters<typeof _removeIntegration>) { return guard(() => _removeIntegration(...a)); }
export async function removeMember(...a: Parameters<typeof _removeMember>) { return guard(() => _removeMember(...a)); }
export async function saveGuardrails(...a: Parameters<typeof _saveGuardrails>) { return guard(() => _saveGuardrails(...a)); }
export async function setDiscipline(...a: Parameters<typeof _setDiscipline>) { return guard(() => _setDiscipline(...a)); }
export async function saveRules(...a: Parameters<typeof _saveRules>) { return guard(() => _saveRules(...a)); }
export async function saveAutomation(...a: Parameters<typeof _saveAutomation>) { return guard(() => _saveAutomation(...a)); }
export async function toggleAutomation(...a: Parameters<typeof _toggleAutomation>) { return guard(() => _toggleAutomation(...a)); }
export async function deleteAutomation(...a: Parameters<typeof _deleteAutomation>) { return guard(() => _deleteAutomation(...a)); }
export async function runAutomationNow(...a: Parameters<typeof _runAutomationNow>) { return guard(() => _runAutomationNow(...a)); }
export async function saveUserCredential(...a: Parameters<typeof _saveUserCredential>) { return guard(() => _saveUserCredential(...a)); }
export async function newConnectCommand(...a: Parameters<typeof _newConnectCommand>) { return guard(() => _newConnectCommand(...a)); }
export async function deleteUserCredential(...a: Parameters<typeof _deleteUserCredential>) { return guard(() => _deleteUserCredential(...a)); }
export async function saveMcp(...a: Parameters<typeof _saveMcp>) { return guard(() => _saveMcp(...a)); }
export async function toggleMcp(...a: Parameters<typeof _toggleMcp>) { return guard(() => _toggleMcp(...a)); }
export async function deleteMcp(...a: Parameters<typeof _deleteMcp>) { return guard(() => _deleteMcp(...a)); }
export async function saveClaudeEndpoint(...a: Parameters<typeof _saveClaudeEndpoint>) { return guard(() => _saveClaudeEndpoint(...a)); }
export async function saveCustomEndpoint(...a: Parameters<typeof _saveCustomEndpoint>) { return guard(() => _saveCustomEndpoint(...a)); }
export async function saveMyPrefs(...a: Parameters<typeof _saveMyPrefs>) { return guard(() => _saveMyPrefs(...a)); }
export async function saveAvatar(...a: Parameters<typeof _saveAvatar>) { return guard(() => _saveAvatar(...a)); }
export async function archiveWorkspace(...a: Parameters<typeof _archiveWorkspace>) { return guard(() => _archiveWorkspace(...a)); }
export async function saveAppearance(...a: Parameters<typeof _saveAppearance>) { return guard(() => _saveAppearance(...a)); }
export async function toggleStar(...a: Parameters<typeof _toggleStar>) { return guard(() => _toggleStar(...a)); }
export async function rebuildRepoSnapshot(...a: Parameters<typeof _rebuildRepoSnapshot>) { return guard(() => _rebuildRepoSnapshot(...a)); }
export async function replaceAskSandbox(...a: Parameters<typeof _replaceAskSandbox>) { return guard(() => _replaceAskSandbox(...a)); }
export async function stopTaskSandbox(...a: Parameters<typeof _stopTaskSandbox>) { return guard(() => _stopTaskSandbox(...a)); }
export async function saveRouting(...a: Parameters<typeof _saveRouting>) { return guard(() => _saveRouting(...a)); }
export async function startEval(...a: Parameters<typeof _startEval>) { return guard(() => _startEval(...a)); }
export async function cancelEval(...a: Parameters<typeof _cancelEval>) { return guard(() => _cancelEval(...a)); }
export async function deleteEval(...a: Parameters<typeof _deleteEval>) { return guard(() => _deleteEval(...a)); }
export async function saveTraceSetting(...a: Parameters<typeof _saveTraceSetting>) { return guard(() => _saveTraceSetting(...a)); }
export async function deleteTraces(...a: Parameters<typeof _deleteTraces>) { return guard(() => _deleteTraces(...a)); }
export async function createTicket(...a: Parameters<typeof _createTicket>) { return guard(() => _createTicket(...a)); }
export async function replyTicket(...a: Parameters<typeof _replyTicket>) { return guard(() => _replyTicket(...a)); }
export async function investigateTicket(...a: Parameters<typeof _investigateTicket>) { return guard(() => _investigateTicket(...a)); }
export async function escalateTicket(...a: Parameters<typeof _escalateTicket>) { return guard(() => _escalateTicket(...a)); }
export async function setTicketStatus(...a: Parameters<typeof _setTicketStatus>) { return guard(() => _setTicketStatus(...a)); }
export async function saveSupportSettings(...a: Parameters<typeof _saveSupportSettings>) { return guard(() => _saveSupportSettings(...a)); }
export async function saveAnswerManual(...a: Parameters<typeof _saveAnswerManual>) { return guard(() => _saveAnswerManual(...a)); }
export async function recheckAnswerNow(...a: Parameters<typeof _recheckAnswerNow>) { return guard(() => _recheckAnswerNow(...a)); }
export async function deleteAnswer(...a: Parameters<typeof _deleteAnswer>) { return guard(() => _deleteAnswer(...a)); }
export async function saveAskToMemory(...a: Parameters<typeof _saveAskToMemory>) { return guard(() => _saveAskToMemory(...a)); }
