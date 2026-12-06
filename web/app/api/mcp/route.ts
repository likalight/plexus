import { TOOLS, authenticate, callTool } from "@/lib/mcp-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Rpc = { jsonrpc: "2.0"; id?: string | number | null; method: string; params?: Record<string, unknown> };

/** Plexus MCP server (Streamable HTTP, JSON responses). */
export async function POST(req: Request) {
  const ctx = await authenticate(req);
  if (!ctx) return Response.json({ error: "Send a Plexus access token: Authorization: Bearer tdm_…" }, { status: 401, headers: { "www-authenticate": "Bearer" } });
  const body = await req.json().catch(() => null) as Rpc | Rpc[] | null;
  if (!body) return Response.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400 });
  const one = async (m: Rpc) => {
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id ?? null, result });
    try {
      switch (m.method) {
        case "initialize": return ok({ protocolVersion: (m.params?.protocolVersion as string) ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "plexus", version: "0.1.0" }, instructions: `Workspace: ${ctx.ws.name}. Create tasks, ask about the code, read and add team memory.` });
        case "ping": return ok({});
        case "tools/list": return ok({ tools: TOOLS });
        case "tools/call": return ok(await callTool(ctx, String(m.params?.name), (m.params?.arguments ?? {}) as Record<string, unknown>));
        default:
          if (m.method.startsWith("notifications/")) return null;
          return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32601, message: `Method not found: ${m.method}` } };
      }
    } catch (e) {
      return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32603, message: (e as Error).message } };
    }
  };
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(one))).filter(Boolean);
    return out.length ? Response.json(out) : new Response(null, { status: 202 });
  }
  const out = await one(body);
  return out ? Response.json(out) : new Response(null, { status: 202 });
}

export async function GET() {
  return new Response("Plexus MCP server. POST JSON-RPC here with Authorization: Bearer <token>.", { status: 405, headers: { allow: "POST" } });
}
