import { liveCode, psScript } from "@/lib/connect";

export const dynamic = "force-dynamic";

/** The Windows PowerShell connect script for a one-time code. */
export async function GET(_req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const body = (await liveCode(code)) ? psScript(code)
    : `Write-Host "This Plexus connect command has expired or was already used. Get a new one in Plexus: Settings -> You."\n`;
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
}
