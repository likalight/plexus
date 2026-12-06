import { eq, sql } from "drizzle-orm";
import { db, t } from "@/db";

/**
 * Event mode, for running Plexus at a hackathon (e.g. EVENT_NAME="SIT HackRift").
 * Organisers can supply model keys so teams don't need their own; each workspace then has a token cap.
 * A workspace's own key always takes precedence over the event's.
 */
export const EVENT_NAME = process.env.EVENT_NAME?.trim() || null;

const KEYS: Record<string, string | undefined> = {
  anthropic: process.env.EVENT_ANTHROPIC_API_KEY,
  openai: process.env.EVENT_OPENAI_API_KEY,
  openrouter: process.env.EVENT_OPENROUTER_API_KEY,
};

/** Total tokens a workspace may spend on the event's keys. 0 means no cap. Default: 3 million. */
export const EVENT_TOKEN_CAP = Number(process.env.EVENT_WORKSPACE_TOKEN_CAP ?? 3_000_000);

export const eventProviders = () => Object.entries(KEYS).filter(([, v]) => !!v).map(([k]) => k);
export const hasEventCredits = () => eventProviders().length > 0;

export async function eventTokensUsed(workspaceId: string): Promise<number> {
  const [r] = await db.select({ n: sql<number>`coalesce(sum(${t.agentRuns.inputTokens} + ${t.agentRuns.outputTokens}), 0)::bigint` })
    .from(t.agentRuns).innerJoin(t.tasks, eq(t.agentRuns.taskId, t.tasks.id)).where(eq(t.tasks.workspaceId, workspaceId));
  return Number(r?.n ?? 0);
}

/** The event's key for a provider, if any, after checking the workspace is under its cap. Throws when over. */
export async function eventKey(workspaceId: string, provider: string): Promise<string | null> {
  const key = KEYS[provider];
  if (!key) return null;
  if (EVENT_TOKEN_CAP > 0) {
    const used = await eventTokensUsed(workspaceId);
    if (used >= EVENT_TOKEN_CAP) {
      throw new Error(`Your team has used its ${EVENT_NAME ?? "event"} credits (${used.toLocaleString()} of ${EVENT_TOKEN_CAP.toLocaleString()} tokens). Ask an organiser for more, or add your own key in Settings → Models & keys.`);
    }
  }
  return key;
}
