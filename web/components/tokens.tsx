"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";

/** Create and revoke MCP access tokens. A new token is shown once, here, and never again. */
export function Tokens({ ws, appUrl, tokens }: { ws: string; appUrl: string; tokens: { id: string; name: string; expiresAt: string | null; lastUsedAt: string | null }[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [days, setDays] = useState(90);
  const [fresh, setFresh] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const create = async () => {
    setErr("");
    const r = await fetch(`/api/w/${ws}/tokens`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: name || "MCP client", days }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return setErr(j.error ?? "Couldn't create the token");
    setFresh(j.token); setName(""); router.refresh();
  };
  const revoke = async (id: string) => { await fetch(`/api/w/${ws}/tokens?id=${id}`, { method: "DELETE" }); router.refresh(); };
  const config = JSON.stringify({ mcpServers: { plexus: { type: "http", url: `${appUrl}/api/mcp`, headers: { Authorization: `Bearer ${fresh ?? "<your-token>"}` } } } }, null, 2);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <label className="sr-only" htmlFor="tok-name">Token name</label>
        <input id="tok-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Token name, e.g. Cursor" className="input flex-1 min-w-48" />
        <label className="sr-only" htmlFor="tok-days">Expires</label>
        <select id="tok-days" value={days} onChange={(e) => setDays(Number(e.target.value))} className="input w-auto">
          <option value={30}>30 days</option><option value={90}>90 days</option><option value={365}>1 year</option>
        </select>
        <button onClick={create} className="btn-primary h-9">Create token</button>
      </div>
      {err && <p className="text-[12px] text-danger">{err}</p>}
      {fresh && <div className="rounded-lg border border-accent/40 bg-accent/5 p-3 text-[12px] space-y-1"><div>Copy it now. It won&apos;t be shown again.</div><code className="font-mono break-all text-accent">{fresh}</code></div>}
      <div className="divide-y divide-line">
        {tokens.map((x) => (
          <div key={x.id} className="flex items-center gap-3 py-2 text-[13px]">
            <span className="flex-1">{x.name}</span>
            <span className="text-[12px] text-faint">{x.lastUsedAt ? `used ${x.lastUsedAt.slice(0, 10)}` : "never used"} · expires {x.expiresAt?.slice(0, 10)}</span>
            <button onClick={() => revoke(x.id)} className="text-[12px] text-faint hover:text-danger">Revoke</button>
          </div>
        ))}
        {!tokens.length && <p className="text-[12px] text-faint py-2">No tokens yet.</p>}
      </div>
      <div>
        <div className="label mb-1">Client config</div>
        <pre className="text-[11.5px] font-mono bg-bg border border-line rounded-lg p-3 overflow-x-auto">{config}</pre>
      </div>
    </div>
  );
}
