import { db, t, notifyTask } from "@/db";

export const MAX_PAGE_BYTES = 500_000;

/** Save an HTML report an agent published, as a "page" artifact on the task. */
export async function savePage(o: { taskId: string; runId: string; title: string; html: string }) {
  const html = o.html.trim();
  if (!/<html|<body|<h1|<main|<section|<div/i.test(html)) throw new Error("A page must be an HTML document");
  if (Buffer.byteLength(html) > MAX_PAGE_BYTES) throw new Error("Pages are limited to 500 KB of HTML");
  const [a] = await db.insert(t.artifacts).values({ taskId: o.taskId, runId: o.runId, kind: "page", label: o.title.slice(0, 120) || "Report", path: "", body: html }).returning();
  await notifyTask(o.taskId, "step");
  return a;
}

export const PAGE_GUIDE = "Publish a page only when someone asks for a page, report or write-up, or when a skill whose name ends in -review finishes. A page is one self-contained HTML document: inline CSS, no external scripts, fonts or images from other sites, readable on a phone. Lead with the outcome in one sentence, then the evidence.";
