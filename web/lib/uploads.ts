import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { get, put } from "@vercel/blob";

const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp", gif: "image/gif" };
export const MAX_IMAGES = 4;
export const MAX_IMAGE_BYTES = 1_500_000;

/** Parse a data URL from the composer into bytes, checking type and size. */
export function parseImage(dataUrl: string): { buf: Buffer; ext: string } | null {
  const m = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const buf = Buffer.from(m[2], "base64");
  if (!buf.length || buf.length > MAX_IMAGE_BYTES) return null;
  return { buf, ext: m[1] === "jpeg" ? "jpg" : m[1] };
}

/** Store an image attached to a task. Same place and access rules as QA captures: "<taskId>/<file>". */
export async function saveTaskImage(taskId: string, n: number, img: { buf: Buffer; ext: string }) {
  const path = `${taskId}/upload-${n}.${img.ext}`;
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    await put(`plexus/${path}`, img.buf, { access: "private", contentType: TYPES[img.ext], addRandomSuffix: false, allowOverwrite: true });
  } else {
    const p = resolve(process.env.ARTIFACT_DIR ?? "./.artifacts", path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, img.buf);
  }
  return path;
}

export async function readTaskImage(path: string): Promise<Buffer | null> {
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const r = await get(`plexus/${path}`, { access: "private" }).catch(() => null);
    if (!r?.stream) return null;
    return Buffer.from(await new Response(r.stream as ReadableStream).arrayBuffer());
  }
  try { return readFileSync(resolve(process.env.ARTIFACT_DIR ?? "./.artifacts", path)); } catch { return null; }
}
