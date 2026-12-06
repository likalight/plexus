import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { liveCode, saveCredential } from "@/lib/connect";

export const dynamic = "force-dynamic";

/** Receives what the laptop connect script found. The one-time code is the only credential. */
export async function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const c = await liveCode(code);
  if (!c) return new Response("This connect command has expired or was already used. Get a new one in Plexus.\n", { status: 410 });
  const type = req.headers.get("content-type") ?? "";
  const raw: Record<string, string> = type.includes("json")
    ? await req.json().catch(() => ({}))
    : Object.fromEntries([...(await req.formData()).entries()].map(([k, v]) => [k, String(v)]));
  const linked: string[] = []; const problems: string[] = [];
  for (const p of ["claude", "codex"] as const) {
    const v = raw[p]?.trim();
    if (!v) continue;
    try { await saveCredential(c.userId, p, v); linked.push(p); } catch (e) { problems.push((e as Error).message); }
  }
  if (!linked.length) return new Response(`Nothing was linked. ${problems.join(" ")}\n`, { status: 400 });
  await db.update(t.connectCodes).set({ usedAt: new Date(), linked }).where(eq(t.connectCodes.code, code));
  const names = linked.map((p) => (p === "claude" ? "Claude plan (Claude Code)" : "ChatGPT plan (Codex)")).join(" and ");
  return new Response(`Connected your ${names} to Plexus. Tasks you start now run on it. You can close this window.${problems.length ? `\nNote: ${problems.join(" ")}` : ""}\n`);
}
