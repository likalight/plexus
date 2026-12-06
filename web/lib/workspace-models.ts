import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { decrypt } from "./crypto";
import { MODEL_CHOICES } from "./models";
import type { CustomEndpoint } from "./llm";
import { AUTO } from "./routing";

/** The workspace's own endpoint, if one is saved. */
export async function customEndpoint(workspaceId: string): Promise<CustomEndpoint | null> {
  const [k] = await db.select().from(t.modelKeys).where(and(eq(t.modelKeys.workspaceId, workspaceId), eq(t.modelKeys.provider, "custom")));
  if (!k) return null;
  try { return JSON.parse(decrypt(k.keyEnc)) as CustomEndpoint; } catch { return null; }
}

/** Models offered in this workspace's pickers: the standard list plus the models on its own endpoint. */
export async function workspaceModels(workspaceId: string) {
  const ep = await customEndpoint(workspaceId);
  const own = (ep?.models ?? []).map((m) => ({ id: `custom:${m}`, label: `${m} (your endpoint)` }));
  const [ws] = await db.select({ rules: t.workspaces.rules }).from(t.workspaces).where(eq(t.workspaces.id, workspaceId));
  const r = ws?.rules?.routing;
  const auto = r?.own && r?.frontier ? [{ id: AUTO, label: "Auto: your model + frontier" }] : [];
  return [...auto, ...own, ...MODEL_CHOICES];
}
