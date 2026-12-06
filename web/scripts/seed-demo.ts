/** Seeds a demo user, workspace, local repo and one task using the offline model. */
import { eq } from "drizzle-orm";
import { db, t, pool } from "@/db";
import { createTask } from "@/lib/tasks";

const email = process.argv[2] ?? "demo@plexus.local";
let [u] = await db.select().from(t.users).where(eq(t.users.email, email));
if (!u) [u] = await db.insert(t.users).values({ email, name: "Demo", onboardedAt: new Date(), onboardingRole: "pm" }).returning();
let [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.slug, "demo"));
if (!ws) {
  [ws] = await db.insert(t.workspaces).values({ name: "Demo", slug: "demo", defaultModel: "mock:demo" }).returning();
  await db.insert(t.members).values({ workspaceId: ws.id, userId: u.id, role: "admin" });
  await db.insert(t.repos).values({ workspaceId: ws.id, fullName: `local:${process.cwd()}/../demo-repo`, image: "node:22-bookworm",
    setupScript: "true", devCommand: "python3 -m http.server $PORT --bind 0.0.0.0", previewPort: 3000 });
  await db.insert(t.skills).values({ workspaceId: ws.id, name: "design.md", bodyMd: "Use the existing table styles. Buttons are 8px radius." });
  await db.insert(t.memoryEntries).values({ workspaceId: ws.id, title: "Stack", bodyMd: "Static HTML for now." });
}
if (process.argv[3] !== "--no-task") {
  const { key } = await createTask({ workspaceId: ws.id, title: "Add an Export to CSV button to the invoices page", createdBy: u.id, actorLabel: u.name ?? "Demo" });
  console.log("created", key);
}
await pool.end();
