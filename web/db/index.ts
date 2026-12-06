import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const g = globalThis as unknown as { __pool?: Pool };
export const pool = g.__pool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.DB_POOL_MAX ?? 5) });
if (process.env.NODE_ENV !== "production") g.__pool = pool;

export const db = drizzle(pool, { schema, casing: "snake_case" });
export * as t from "./schema";

/**
 * Change hook kept for call sites. Clients poll (works on serverless and pooled Postgres),
 * so this only bumps the task's updated_at for cheap change detection.
 */
export async function notifyTask(taskId: string, _type: string) {
  await pool.query("update tasks set updated_at = now() where id = $1", [taskId]).catch(() => {});
}
