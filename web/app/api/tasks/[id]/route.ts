import { requireTaskAccess, route } from "@/lib/authz";
import { taskState } from "@/lib/queries";
import { touchAndList } from "@/lib/presence";
import { kick } from "@/lib/runner";

export const dynamic = "force-dynamic";
// Agent work is drained in the background of these polls when the app runs on Vercel.
export const maxDuration = 300;

/** Full task state. The task page polls this; each poll also marks the viewer as present. */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const { id } = await params;
  const { role, user } = await requireTaskAccess(id);
  kick();
  const [s, viewers] = await Promise.all([taskState(id, { userId: user.id, role }), touchAndList(id, user)]);
  return Response.json({ ...s, role, viewers });
});
