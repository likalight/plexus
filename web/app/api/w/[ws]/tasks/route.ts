import { z } from "zod";
import { requireMember, route } from "@/lib/authz";
import { createTask } from "@/lib/tasks";
import { HttpError } from "@/lib/authz";
import { parseImage, saveTaskImage } from "@/lib/uploads";
import { db, t } from "@/db";
import { eq } from "drizzle-orm";

const Body = z.object({
  prompt: z.string().trim().min(3).max(8000),
  mode: z.enum(["task", "plan", "ask"]).default("task"),
  model: z.string().max(120).optional(),
  priority: z.enum(["high", "medium", "low"]).optional(),
  repoId: z.string().uuid().optional(),
  images: z.array(z.string().max(2_100_000)).max(4).optional(),
});

/** Turn a rough prompt into a task. Both modes start with a codebase-aware plan; "plan" waits for review. */
export const POST = route(async (req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { user, ws } = await requireMember(slug, "builder");
  const b = Body.parse(await req.json());
  const imgs = (b.images ?? []).map(parseImage);
  if (imgs.some((x) => !x)) throw new HttpError(400, "Images must be PNG, JPG, WebP or GIF, under 1.5 MB each");
  const firstLine = b.prompt.split("\n")[0];
  const title = firstLine.length > 90 ? `${firstLine.slice(0, 87)}…` : firstLine;
  const { task, key } = await createTask({
    workspaceId: ws.id, title, description: b.prompt, priority: b.priority, model: b.model, repoId: b.repoId,
    labels: b.mode === "plan" ? ["plan"] : b.mode === "ask" ? ["ask"] : [], createdBy: user.id, actorLabel: user.name ?? user.email ?? "someone",
    kind: b.mode === "ask" ? "ask" : "change",
  });
  if (imgs.length) {
    const paths: string[] = [];
    for (const [i, img] of imgs.entries()) paths.push(await saveTaskImage(task.id, i + 1, img!));
    await db.update(t.tasks).set({ images: paths }).where(eq(t.tasks.id, task.id));
  }
  return Response.json({ id: task.id, number: task.number, key });
});
