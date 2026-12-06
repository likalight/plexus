import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireTaskAccess, route, HttpError } from "@/lib/authz";

/** A page an agent published, opened on its own. Served with a sandbox CSP so it can't run scripts or act as Plexus. */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new HttpError(404, "Not found");
  const [a] = await db.select().from(t.artifacts).where(eq(t.artifacts.id, id));
  if (!a || a.kind !== "page") throw new HttpError(404, "Not found");
  await requireTaskAccess(a.taskId);
  return new Response(a.body ?? "", {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "sandbox; default-src 'none'; img-src data: https:; style-src 'unsafe-inline'; font-src data:",
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
    },
  });
});
