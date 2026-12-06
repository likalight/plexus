import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireTaskAccess, route } from "@/lib/authz";
import * as sbx from "@/lib/sandbox";

export const maxDuration = 60;

/** The sandbox's working diff against the base branch. ?download=1 returns a .patch file. */
export const GET = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { task, ws } = await requireTaskAccess(id);
  if (!task.sandboxId || !task.repoId) return Response.json({ diff: "", stat: "" });
  const [repo] = await db.select().from(t.repos).where(eq(t.repos.id, task.repoId));
  const diff = await sbx.diff(task.sandboxId, repo.defaultBranch);
  if (new URL(req.url).searchParams.get("download")) {
    return new Response(diff, { headers: {
      "content-type": "text/x-diff", "content-disposition": `attachment; filename="${ws.taskPrefix}-${task.number}.patch"`,
    } });
  }
  return Response.json({ diff, stat: await sbx.changedFiles(task.sandboxId, repo.defaultBranch) });
});
