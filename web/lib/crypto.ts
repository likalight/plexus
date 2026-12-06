import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const key = () => {
  const k = process.env.ENCRYPTION_KEY;
  if (!k || k.length !== 64) throw new Error("ENCRYPTION_KEY must be 32 bytes hex");
  return Buffer.from(k, "hex");
};

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}

export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

export const encryptJson = (v: unknown) => encrypt(JSON.stringify(v));
export const decryptJson = <T>(blob: string | null | undefined, fallback: T): T =>
  blob ? (JSON.parse(decrypt(blob)) as T) : fallback;

export const mask = (s: string) => (s.length <= 8 ? "••••" : `${s.slice(0, 4)}••••${s.slice(-4)}`);
