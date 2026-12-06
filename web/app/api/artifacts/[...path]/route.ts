import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { get } from "@vercel/blob";
import { requireTaskAccess, route, HttpError } from "@/lib/authz";

/**
 * QA screenshots and recordings. Path is "<taskId>/<file>"; access is checked against the task.
 * Hosted: read from the private Blob store. Local: read from ARTIFACT_DIR.
 */
export const GET = route(async (_req: Request, { params }: { params: Promise<{ path: string[] }> }) => {
  const { path } = await params;
  const [taskId, file] = path;
  if (!taskId || !file || path.length !== 2 || !/^[\w.-]+\.(png|webm|gif|jpg|webp)$/.test(file)) throw new HttpError(404, "Not found");
  await requireTaskAccess(taskId);
  const ext = file.split(".").pop()!;
  const headers = { "content-type": ({ webm: "video/webm", gif: "image/gif", jpg: "image/jpeg", webp: "image/webp" } as Record<string, string>)[ext] ?? "image/png", "cache-control": "private, max-age=3600" };

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const r = await get(`plexus/${taskId}/${file}`, { access: "private" }).catch(() => null);
    if (!r) throw new HttpError(404, "Not found");
    return new Response(r.stream as ReadableStream, { headers });
  }
  const root = resolve(process.env.ARTIFACT_DIR!);
  const p = resolve(root, taskId, file);
  if (!p.startsWith(root + "/")) throw new HttpError(404, "Not found");
  const buf = await readFile(p).catch(() => { throw new HttpError(404, "Not found"); });
  return new Response(new Uint8Array(buf), { headers });
});
