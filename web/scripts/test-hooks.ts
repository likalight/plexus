/** Checks inbound webhooks: signatures, Slack challenge, task creation, de-duplication. */
import { createHmac } from "node:crypto";
import { eq, and } from "drizzle-orm";
import { db, t, pool } from "@/db";
import { encryptJson } from "@/lib/crypto";

const BASE = "http://localhost:3000";
const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.slug, "demo"));
await db.delete(t.integrations).where(eq(t.integrations.workspaceId, ws.id));
const tok = (k: string) => `test-${k}-${Date.now()}`;
const slackTok = tok("slack"), linTok = tok("linear"), jiraTok = tok("jira");
await db.insert(t.integrations).values([
  { workspaceId: ws.id, kind: "slack", configEnc: encryptJson({ signingSecret: "s3cret" }), inboundToken: slackTok },
  { workspaceId: ws.id, kind: "linear", configEnc: encryptJson({ webhookSecret: "lin" }), inboundToken: linTok },
  { workspaceId: ws.id, kind: "jira", configEnc: encryptJson({}), inboundToken: jiraTok },
]);
const before = (await db.select().from(t.tasks).where(eq(t.tasks.workspaceId, ws.id))).length;

const slack = (body: object, secret = "s3cret") => {
  const raw = JSON.stringify(body), ts = String(Math.floor(Date.now() / 1000));
  const sig = "v0=" + createHmac("sha256", secret).update(`v0:${ts}:${raw}`).digest("hex");
  return fetch(`${BASE}/api/hooks/slack/${slackTok}`, { method: "POST", body: raw, headers: { "x-slack-request-timestamp": ts, "x-slack-signature": sig } });
};
const r1 = await slack({ type: "url_verification", challenge: "abc" });
console.log("slack challenge:", r1.status, (await r1.json()).challenge === "abc");
console.log("slack bad signature:", (await slack({ type: "url_verification", challenge: "x" }, "wrong")).status);
const ev = { type: "event_callback", event_id: `Ev${Date.now()}`, event: { type: "app_mention", text: "<@U1> add dark mode to settings", channel: "C1", ts: "1.1", user: "U2" } };
console.log("slack mention:", (await slack(ev)).status, "duplicate:", (await slack(ev)).status);

const lin = { type: "Issue", action: "create", url: "https://linear.app/x/1", data: { id: `iss-${Date.now()}`, identifier: "ENG-7", title: "Fix the login redirect", description: "Users land on /", priority: 1, labels: [] } };
const lraw = JSON.stringify(lin);
const lsig = createHmac("sha256", "lin").update(lraw).digest("hex");
console.log("linear:", (await fetch(`${BASE}/api/hooks/linear/${linTok}`, { method: "POST", body: lraw, headers: { "linear-signature": lsig } })).status,
  "bad sig:", (await fetch(`${BASE}/api/hooks/linear/${linTok}`, { method: "POST", body: lraw, headers: { "linear-signature": "00" } })).status);

const jira = { webhookEvent: "jira:issue_created", issue: { id: Date.now(), key: "PROJ-3", fields: { summary: "Add CSV export", description: "From the invoices page", priority: { name: "High" } } } };
console.log("jira:", (await fetch(`${BASE}/api/hooks/jira/${jiraTok}`, { method: "POST", body: JSON.stringify(jira) })).status);
console.log("wrong token:", (await fetch(`${BASE}/api/hooks/jira/nope`, { method: "POST", body: "{}" })).status);

const after = await db.select().from(t.tasks).where(and(eq(t.tasks.workspaceId, ws.id)));
console.log("tasks created:", after.length - before, after.filter((x) => x.source !== "web").map((x) => `${x.source}:${x.priority}:${x.title}`));
await db.delete(t.integrations).where(eq(t.integrations.workspaceId, ws.id));
await pool.end();
