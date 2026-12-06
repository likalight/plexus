import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { addCollaborator, githubLogin, githubToken } from "@/lib/github";
import { audit } from "@/lib/audit";

export type CollabResult = "invited" | "already" | "failed" | "no-github" | "no-repo";

/**
 * Give a member push access to the workspace's GitHub repos, using an admin's token (the owner's by default),
 * so their own builds can push branches and open PRs.
 */
export async function grantRepoAccess(workspaceId: string, memberId: string, viaUserId: string | null): Promise<CollabResult> {
  const repos = (await db.select().from(t.repos).where(eq(t.repos.workspaceId, workspaceId)))
    .filter((r) => r.provider === "github" && !r.fullName.startsWith("local:"));
  if (!repos.length) return "no-repo";
  const [login, token] = await Promise.all([githubLogin(memberId), viaUserId ? githubToken(viaUserId) : null]);
  if (!login || !token) return "no-github";
  let out: CollabResult = "already";
  for (const r of repos) {
    const res = await addCollaborator(token, r.fullName, login);
    if (res === "failed") out = "failed"; else if (res === "invited" && out !== "failed") out = "invited";
  }
  return out;
}

/** Join a workspace with its team link. Returns null when the link is wrong or turned off. */
export async function joinWithCode(code: string, user: { id: string; name: string | null; email: string | null }) {
  const [ws] = await db.select().from(t.workspaces).where(and(eq(t.workspaces.joinCode, code), eq(t.workspaces.archived, false)));
  if (!ws) return null;
  const [existing] = await db.select().from(t.members).where(and(eq(t.members.workspaceId, ws.id), eq(t.members.userId, user.id)));
  if (!existing) {
    await db.insert(t.members).values({ workspaceId: ws.id, userId: user.id, role: ws.joinRole, discipline: "engineering" }).onConflictDoNothing();
    await db.update(t.users).set({ onboardedAt: new Date() }).where(eq(t.users.id, user.id));
    await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name ?? user.email ?? "someone", action: "member.joined_with_link", meta: { role: ws.joinRole } });
  }
  const collab = await grantRepoAccess(ws.id, user.id, ws.ownerId);
  return { ws, collab, already: !!existing };
}
