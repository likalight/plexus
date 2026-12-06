import { db, t } from "@/db";

type Exec = Pick<typeof db, "insert">;

export async function audit(e: {
  workspaceId: string; actorId?: string | null; actorLabel: string; action: string;
  taskId?: string | null; meta?: Record<string, unknown>;
}, exec: Exec = db) {
  await exec.insert(t.auditEvents).values({
    workspaceId: e.workspaceId, actorId: e.actorId ?? null, actorLabel: e.actorLabel,
    action: e.action, taskId: e.taskId ?? null, meta: e.meta ?? {},
  });
}
