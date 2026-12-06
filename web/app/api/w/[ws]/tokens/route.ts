import { z } from "zod";
import { randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, route } from "@/lib/authz";
import { hashToken } from "@/lib/mcp-server";
import { audit } from "@/lib/audit";

const Body = z.object({ name: z.string().trim().min(1).max(60), days: z.number().int().min(1).max(365) });

/** Create a personal MCP access token. The token is shown once; only its hash is stored. */
export const POST = route(async (req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { ws, user } = await requireMember(slug);
  const b = Body.parse(await req.json());
  const n = await db.select({ id: t.apiTokens.id }).from(t.apiTokens).where(eq(t.apiTokens.userId, user.id));
  if (n.length >= 20) return Response.json({ error: "You have 20 tokens. Revoke one first." }, { status: 400 });
  const token = `tdm_${randomBytes(24).toString("base64url")}`;
  await db.insert(t.apiTokens).values({ userId: user.id, workspaceId: ws.id, name: b.name, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + b.days * 864e5) });
  await audit({ workspaceId: ws.id, actorId: user.id, actorLabel: user.name ?? user.email ?? "someone", action: "mcp_token.created", meta: { name: b.name } });
  return Response.json({ token });
});

export const DELETE = route(async (req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { user } = await requireMember(slug);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  await db.delete(t.apiTokens).where(and(eq(t.apiTokens.id, id), eq(t.apiTokens.userId, user.id)));
  return Response.json({ ok: true });
});
