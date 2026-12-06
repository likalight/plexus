import { z } from "zod";
import { requireTaskAccess, route } from "@/lib/authz";
import { recordAnswers } from "@/lib/answers";

const Body = z.object({
  messageId: z.string().uuid(),
  answers: z.record(z.string(), z.object({ value: z.string().max(500), letter: z.string().max(1).optional() })).default({}),
  /** Answer the rest with the recommended option and start planning. */
  fillRest: z.boolean().optional(),
});

/** Answer some or all of the planner's questions. Each teammate can answer the ones for their discipline. */
export const POST = route(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { user } = await requireTaskAccess(id, "builder");
  const b = Body.parse(await req.json());
  const r = await recordAnswers(id, b.messageId, b.answers, { id: user.id, name: user.name ?? user.email ?? "Teammate" }, { fillRest: b.fillRest });
  return Response.json({ ok: true, ...r });
});
