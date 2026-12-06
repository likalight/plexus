/**
 * "Connect your laptop": a one-time command a teammate runs on their own computer.
 * It finds Claude Code and Codex, and links that person's Claude or ChatGPT plan to Plexus,
 * so the tasks they start run on their own subscription. Nothing else leaves the laptop.
 */
import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db, t } from "@/db";
import { encrypt } from "@/lib/crypto";
import { HttpError } from "@/lib/authz";

export const CONNECT_TTL_MS = 15 * 60_000;

/** Throws a readable error when a pasted or uploaded plan credential is the wrong shape. */
export function checkCredential(provider: string, secret: string) {
  if (provider === "claude") {
    if (!/^sk-ant-oat\d*-[\w-]{20,}$/.test(secret)) throw new HttpError(400, "That doesn't look like a Claude setup token. Run `claude setup-token` and use the token it prints (it starts with sk-ant-oat).");
  } else if (provider === "codex") {
    try { const j = JSON.parse(secret); if (!j.tokens && !j.OPENAI_API_KEY) throw new Error(); } catch { throw new HttpError(400, "That isn't a Codex sign-in. Run `codex login`, then try again."); }
  } else throw new HttpError(400, "Unknown provider");
}

export async function saveCredential(userId: string, provider: string, secret: string) {
  checkCredential(provider, secret);
  await db.insert(t.userCredentials).values({ userId, provider, secretEnc: encrypt(secret) })
    .onConflictDoUpdate({ target: [t.userCredentials.userId, t.userCredentials.provider], set: { secretEnc: encrypt(secret), createdAt: new Date() } });
}

export async function newConnectCode(userId: string) {
  const code = randomBytes(18).toString("base64url");
  await db.insert(t.connectCodes).values({ code, userId, expiresAt: new Date(Date.now() + CONNECT_TTL_MS) });
  return code;
}

/** A code that's unused and unexpired. */
export async function liveCode(code: string) {
  if (!/^[\w-]{20,40}$/.test(code)) return null;
  const [c] = await db.select().from(t.connectCodes)
    .where(and(eq(t.connectCodes.code, code), isNull(t.connectCodes.usedAt), gt(t.connectCodes.expiresAt, new Date())));
  return c ?? null;
}

const appUrl = () => (process.env.APP_URL ?? process.env.AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const connectCommands = (code: string) => ({
  mac: `curl -fsSL ${appUrl()}/connect/${code} | sh`,
  windows: `irm ${appUrl()}/connect/${code}/windows | iex`,
});

/** macOS / Linux. Uses only sh and curl. */
export function shScript(code: string) {
  const post = `${appUrl()}/api/connect/${code}`;
  return `#!/bin/sh
# Plexus: connect this laptop's Claude or ChatGPT plan to your Plexus account.
# It looks for Claude Code and Codex, and sends only their sign-in tokens to ${appUrl()}.
set -u
POST="${post}"
CLAUDE_TOKEN=""
CODEX_FILE=""
echo ""
echo "Plexus is looking for coding agents on this computer..."
if [ -f "$HOME/.codex/auth.json" ]; then
  CODEX_FILE="$HOME/.codex/auth.json"; echo "  [found] Codex, signed in with ChatGPT"
elif command -v codex >/dev/null 2>&1; then
  echo "  [found] Codex, not signed in. Run: codex login   then run this command again."
fi
if command -v claude >/dev/null 2>&1; then
  echo "  [found] Claude Code"
  echo ""
  echo "Claude Code will open your browser to approve a token for Plexus. Approve it, then come back here."
  claude setup-token </dev/tty >/dev/tty 2>&1 || true
  printf "Paste the token Claude Code printed (starts with sk-ant-oat), or press Enter to skip: " >/dev/tty
  read -r CLAUDE_TOKEN </dev/tty || CLAUDE_TOKEN=""
fi
if [ -z "$CLAUDE_TOKEN" ] && [ -z "$CODEX_FILE" ]; then
  echo ""
  echo "Nothing to connect. Install Claude Code (https://claude.com/claude-code) or Codex (npm i -g @openai/codex),"
  echo "sign in, then run this command again. Your team can still use the workspace's model credits."
  exit 1
fi
set -- -fsS -X POST
[ -n "$CLAUDE_TOKEN" ] && set -- "$@" --data-urlencode "claude=$CLAUDE_TOKEN"
[ -n "$CODEX_FILE" ] && set -- "$@" --data-urlencode "codex@$CODEX_FILE"
if RES=$(curl "$@" "$POST"); then echo ""; echo "$RES"; else echo ""; echo "Plexus couldn't save it. The command works once and expires after 15 minutes: get a new one in Plexus."; exit 1; fi
`;
}

/** Windows PowerShell. */
export function psScript(code: string) {
  const post = `${appUrl()}/api/connect/${code}`;
  return `# Plexus: connect this laptop's Claude or ChatGPT plan to your Plexus account.
$ErrorActionPreference = "Stop"
$body = @{}
Write-Host ""
Write-Host "Plexus is looking for coding agents on this computer..."
$codex = Join-Path $env:USERPROFILE ".codex\\auth.json"
if (Test-Path $codex) { $body.codex = Get-Content -Raw $codex; Write-Host "  [found] Codex, signed in with ChatGPT" }
elseif (Get-Command codex -ErrorAction SilentlyContinue) { Write-Host "  [found] Codex, not signed in. Run: codex login   then run this command again." }
if (Get-Command claude -ErrorAction SilentlyContinue) {
  Write-Host "  [found] Claude Code"
  Write-Host "Claude Code will open your browser to approve a token for Plexus. Approve it, then come back here."
  claude setup-token
  $tok = Read-Host "Paste the token Claude Code printed (starts with sk-ant-oat), or press Enter to skip"
  if ($tok) { $body.claude = $tok.Trim() }
}
if ($body.Count -eq 0) { Write-Host "Nothing to connect. Install and sign in to Claude Code or Codex, then run this again."; exit 1 }
try { $r = Invoke-RestMethod -Method Post -Uri "${post}" -Body $body; Write-Host ""; Write-Host $r }
catch { Write-Host "Plexus couldn't save it. The command works once and expires after 15 minutes: get a new one in Plexus." }
`;
}
