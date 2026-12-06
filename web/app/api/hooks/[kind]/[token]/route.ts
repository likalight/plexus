import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { decryptJson } from "@/lib/crypto";
import { createTask } from "@/lib/tasks";
import { fireEvent } from "@/lib/automations";
import { addCustomerMessage, createTicket } from "@/lib/support";
import { kick } from "@/lib/runner";

/**
 * Inbound webhooks. URL: /api/hooks/{slack|linear|jira}/{inboundToken}
 * - slack: Events API, app_mention → task, reply in thread. Verified with the signing secret.
 * - linear: Issue created (optionally only with a label) → task. Verified with Linear-Signature.
 * - jira: issue_created → task. Authenticated by the secret token in the URL.
 * - gitlab: Issue opened → task. Authenticated by X-Gitlab-Token.
 * - telegram: message to the bot (or "/task …" in a group) → task, reply in chat. Verified with the secret token.
 * - teams: outgoing webhook mention → task, reply inline. Verified with the HMAC security token.
 * Every delivery is de-duplicated through inbound_events.
 */
type Cfg = { supportChannel?: string; botToken?: string; signingSecret?: string; webhookSecret?: string; label?: string; baseUrl?: string; accessToken?: string };

/** Reply on a Linear issue, threaded under the comment that mentioned Plexus. */
async function linearReply(apiKey: string, issueId: string, parentId: string | undefined, body: string) {
  await fetch("https://api.linear.app/graphql", {
    method: "POST", headers: { authorization: apiKey, "content-type": "application/json" },
    body: JSON.stringify({ query: "mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }", variables: { input: { issueId, body, ...(parentId ? { parentId } : {}) } } }),
  }).catch(() => {});
}

const safeEq = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

async function firstTime(source: string, externalId: string) {
  const r = await db.insert(t.inboundEvents).values({ source, externalId }).onConflictDoNothing().returning();
  return r.length > 0;
}

export async function POST(req: Request, { params }: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = await params;
  const raw = await req.text();
  const [integ] = await db.select().from(t.integrations).where(and(eq(t.integrations.inboundToken, token), eq(t.integrations.kind, kind)));
  if (!integ) return new Response("not found", { status: 404 });
  const cfg = decryptJson<Cfg>(integ.configEnc, {});
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, integ.workspaceId));
  const appUrl = process.env.APP_URL ?? "http://localhost:3000";

  if (kind === "slack") {
    const ts = req.headers.get("x-slack-request-timestamp") ?? "0";
    const sig = req.headers.get("x-slack-signature") ?? "";
    if (!cfg.signingSecret || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return new Response("bad request", { status: 401 });
    const want = "v0=" + createHmac("sha256", cfg.signingSecret).update(`v0:${ts}:${raw}`).digest("hex");
    if (!safeEq(want, sig)) return new Response("bad signature", { status: 401 });
    const body = JSON.parse(raw);
    if (body.type === "url_verification") return Response.json({ challenge: body.challenge });
    const ev = body.event;
    // A message in the support channel (Slack Connect with customers, or an internal intake channel) is a ticket;
    // replies in its thread join the ticket.
    if (body.type === "event_callback" && ev?.type === "message" && cfg.supportChannel && ev.channel === cfg.supportChannel && !ev.bot_id && !ev.subtype) {
      if (!(await firstTime("slack", body.event_id))) return Response.json({ ok: true });
      const text = String(ev.text ?? "").replace(/<@[A-Z0-9]+>/g, "").trim();
      if (text.length < 3) return Response.json({ ok: true });
      if (ev.thread_ts && ev.thread_ts !== ev.ts) {
        const [tk] = await db.select().from(t.tickets).where(and(eq(t.tickets.workspaceId, ws.id), eq(t.tickets.sourceRef, `${ev.channel}:${ev.thread_ts}`)));
        if (tk) await addCustomerMessage(tk, text);
        return Response.json({ ok: true });
      }
      let name = `Slack user ${ev.user}`;
      if (cfg.botToken) {
        const u = await fetch(`https://slack.com/api/users.info?user=${encodeURIComponent(ev.user)}`, { headers: { authorization: `Bearer ${cfg.botToken}` } }).then((r) => r.json()).catch(() => null);
        name = u?.user?.real_name || u?.user?.name || name;
      }
      await createTicket({ workspaceId: ws.id, subject: text.split("\n")[0].slice(0, 140), body: text, channel: "slack", customerName: name, sourceRef: `${ev.channel}:${ev.ts}` });
      kick();
      return Response.json({ ok: true });
    }
    if (body.type !== "event_callback" || ev?.type !== "app_mention") return Response.json({ ok: true });
    if (!(await firstTime("slack", body.event_id))) return Response.json({ ok: true });
    let prompt = String(ev.text ?? "").replace(/<@[A-Z0-9]+>/g, "").trim();
    if (prompt.length < 3) return Response.json({ ok: true });
    // "ask …" or a question goes to Ask: the answer comes back in the thread. Anything else becomes a task.
    const isAsk = /^ask[:\s]/i.test(prompt) || (/\?\s*$/.test(prompt) && !/^(please\s+)?(fix|add|change|make|build|update|remove)\b/i.test(prompt));
    if (isAsk) {
      prompt = prompt.replace(/^ask[:\s]+/i, "").trim();
      const { task } = await createTask({ workspaceId: ws.id, title: prompt.split("\n")[0].slice(0, 90), description: prompt, kind: "ask",
        labels: ["ask", "slack"], source: "slack", sourceRef: `${ev.channel}:${ev.thread_ts ?? ev.ts}`, actorLabel: `Slack <@${ev.user}>` });
      if (cfg.botToken) {
        await fetch("https://slack.com/api/chat.postMessage", {
          method: "POST", headers: { authorization: `Bearer ${cfg.botToken}`, "content-type": "application/json" },
          body: JSON.stringify({ channel: ev.channel, thread_ts: ev.thread_ts ?? ev.ts, text: `Looking into it. I'll answer here. ${appUrl}/w/${ws.slug}/t/${task.number}` }),
        }).catch(() => {});
      }
      return Response.json({ ok: true });
    }
    // An automation listening for Slack mentions takes over; otherwise the mention becomes a task.
    const [auto] = await fireEvent(ws.id, "inbound.slack", { title: prompt.split("\n")[0].slice(0, 90), body: prompt });
    const { task, key } = auto ?? await createTask({ workspaceId: ws.id, title: prompt.split("\n")[0].slice(0, 90), description: prompt,
      source: "slack", sourceRef: `${ev.channel}:${ev.ts}`, actorLabel: `Slack <@${ev.user}>`, labels: ["slack"] });
    if (cfg.botToken) {
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST", headers: { authorization: `Bearer ${cfg.botToken}`, "content-type": "application/json" },
        body: JSON.stringify({ channel: ev.channel, thread_ts: ev.ts, text: `On it: *${key}* is drafting a plan from the codebase. ${appUrl}/w/${ws.slug}/t/${task.number}` }),
      }).catch(() => {});
    }
    return Response.json({ ok: true });
  }

  if (kind === "linear") {
    const sig = req.headers.get("linear-signature") ?? "";
    if (!cfg.webhookSecret) return new Response("not configured", { status: 401 });
    const want = createHmac("sha256", cfg.webhookSecret).update(raw).digest("hex");
    if (!safeEq(want, sig)) return new Response("bad signature", { status: 401 });
    const body = JSON.parse(raw);
    // "@plexus …" in a Linear comment: start a task with the issue as context and reply in the thread.
    if (body.type === "Comment" && body.action === "create") {
      const c = body.data ?? {};
      const text = String(c.body ?? "");
      if (!/(^|\s)@plexus\b/i.test(text)) return Response.json({ ok: true });
      if (!(await firstTime("linear-comment", String(c.id)))) return Response.json({ ok: true });
      const issue = c.issue ?? {};
      const ask = text.replace(/(^|\s)@plexus\b/gi, " ").trim() || "Take a look at this issue.";
      const title = (issue.title ? `${issue.title}` : ask).slice(0, 90);
      const description = `${ask}\n\nFrom a comment on Linear ${issue.identifier ?? ""}${issue.title ? `: ${issue.title}` : ""}${issue.url ? `\n${issue.url}` : ""}`;
      const autos = await fireEvent(ws.id, "inbound.linear", { title, body: description });
      const made = autos.length ? autos[0] : await createTask({ workspaceId: ws.id, title, description, source: "linear", sourceRef: issue.identifier ?? c.issueId, actorLabel: "Linear comment", labels: ["linear"] });
      if (cfg.accessToken && (c.issueId || issue.id)) await linearReply(cfg.accessToken, c.issueId ?? issue.id, c.id, `On it: [${made.key}](${appUrl}/w/${ws.slug}/t/${made.task.number}) is reading the code and drafting a plan.`);
      return Response.json({ ok: true });
    }
    if (body.type !== "Issue" || body.action !== "create") return Response.json({ ok: true });
    const issue = body.data;
    const labels: string[] = (issue.labels ?? []).map((l: { name: string }) => l.name.toLowerCase());
    if (cfg.label && !labels.includes(cfg.label.toLowerCase())) return Response.json({ ok: true });
    if (!(await firstTime("linear", issue.id))) return Response.json({ ok: true });
    const prio = issue.priority === 1 || issue.priority === 2 ? "high" : issue.priority === 4 ? "low" : "medium";
    const description = `${issue.title}\n\n${issue.description ?? ""}\n\nLinear: ${body.url ?? issue.identifier}`;
    const autos = await fireEvent(ws.id, "inbound.linear", { title: issue.title, body: description });
    if (!autos.length) await createTask({ workspaceId: ws.id, title: issue.title, description,
      priority: prio, source: "linear", sourceRef: issue.identifier, actorLabel: "Linear", labels: ["linear"] });
    return Response.json({ ok: true });
  }

  if (kind === "jira") {
    const body = JSON.parse(raw);
    if (body.webhookEvent !== "jira:issue_created") return Response.json({ ok: true });
    const issue = body.issue;
    if (!(await firstTime("jira", String(issue.id)))) return Response.json({ ok: true });
    const f = issue.fields ?? {};
    const desc = typeof f.description === "string" ? f.description : "";
    const prio = /highest|high/i.test(f.priority?.name ?? "") ? "high" : /low/i.test(f.priority?.name ?? "") ? "low" : "medium";
    const description = `${f.summary ?? ""}\n\n${desc}\n\nJira: ${issue.key}`;
    const autos = await fireEvent(ws.id, "inbound.jira", { title: f.summary ?? issue.key, body: description });
    if (!autos.length) await createTask({ workspaceId: ws.id, title: f.summary ?? issue.key, description,
      priority: prio, source: "jira", sourceRef: issue.key, actorLabel: "Jira", labels: ["jira"] });
    return Response.json({ ok: true });
  }

  if (kind === "gitlab") {
    // GitLab sends the secret token you set on the webhook in X-Gitlab-Token.
    if (!cfg.webhookSecret || !safeEq(cfg.webhookSecret, req.headers.get("x-gitlab-token") ?? "")) return new Response("bad token", { status: 401 });
    const body = JSON.parse(raw);
    const a = body.object_attributes ?? {};
    if (body.object_kind !== "issue" || a.action !== "open") return Response.json({ ok: true });
    const labels: string[] = (body.labels ?? []).map((l: { title: string }) => l.title.toLowerCase());
    if (cfg.label && !labels.includes(cfg.label.toLowerCase())) return Response.json({ ok: true });
    if (!(await firstTime("gitlab", String(a.id)))) return Response.json({ ok: true });
    const ref = `${body.project?.path_with_namespace ?? "gitlab"}#${a.iid}`;
    const description = `${a.title}\n\n${a.description ?? ""}\n\nGitLab: ${a.url ?? ref}`;
    const autos = await fireEvent(ws.id, "inbound.gitlab", { title: a.title, body: description });
    if (!autos.length) await createTask({ workspaceId: ws.id, title: String(a.title).slice(0, 90), description,
      source: "gitlab", sourceRef: ref, actorLabel: "GitLab", labels: ["gitlab"] });
    return Response.json({ ok: true });
  }

  if (kind === "telegram") {
    // Telegram echoes the secret_token Plexus set with setWebhook.
    const want = cfg.botToken ? createHash("sha256").update(`${token}:${cfg.botToken}`).digest("hex").slice(0, 48) : "";
    if (!want || !safeEq(want, req.headers.get("x-telegram-bot-api-secret-token") ?? "")) return new Response("bad token", { status: 401 });
    const body = JSON.parse(raw);
    const m = body.message;
    if (!m?.text || !(await firstTime("telegram", String(body.update_id)))) return Response.json({ ok: true });
    // In groups, only "/task …" or a mention counts; in a direct chat every message does.
    const isGroup = m.chat?.type !== "private";
    let text = String(m.text);
    const cmd = /^\/task(@\w+)?\s*/i;
    if (cmd.test(text)) text = text.replace(cmd, "");
    else if (isGroup && !/@\w*bot\b/i.test(text)) return Response.json({ ok: true });
    text = text.replace(/@\w*bot\b/gi, "").trim();
    const reply = (msg: string) => fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: m.chat.id, reply_to_message_id: m.message_id, text: msg }) }).catch(() => {});
    if (/^\/start/.test(text) || text.length < 3) { await reply("Send me a change you want, like \"/task Add a dark mode toggle\", and I'll start a task in Plexus."); return Response.json({ ok: true }); }
    const who = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.from?.username || "someone";
    const [auto] = await fireEvent(ws.id, "inbound.telegram", { title: text.split("\n")[0].slice(0, 90), body: text });
    const { task, key } = auto ?? await createTask({ workspaceId: ws.id, title: text.split("\n")[0].slice(0, 90), description: text,
      source: "telegram", sourceRef: `${m.chat.id}:${m.message_id}`, actorLabel: `Telegram ${who}`, labels: ["telegram"] });
    await reply(`On it: ${key} is drafting a plan from the codebase. ${appUrl}/w/${ws.slug}/t/${task.number}`);
    return Response.json({ ok: true });
  }

  if (kind === "teams") {
    // Teams outgoing webhook: Authorization: HMAC <base64 HMAC-SHA256 of the body, keyed with the base64 security token>.
    if (!cfg.webhookSecret) return new Response("not configured", { status: 401 });
    const want = "HMAC " + createHmac("sha256", Buffer.from(cfg.webhookSecret, "base64")).update(raw, "utf8").digest("base64");
    if (!safeEq(want, req.headers.get("authorization") ?? "")) return new Response("bad signature", { status: 401 });
    const body = JSON.parse(raw);
    const text = String(body.text ?? "").replace(/<at>[^<]*<\/at>/g, "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    if (text.length < 3) return Response.json({ type: "message", text: "Tell me the change you want and I'll start a task." });
    if (!(await firstTime("teams", String(body.id ?? `${body.conversation?.id}:${body.timestamp}`)))) return Response.json({ type: "message", text: "Already on it." });
    const [auto] = await fireEvent(ws.id, "inbound.teams", { title: text.slice(0, 90), body: text });
    const { task, key } = auto ?? await createTask({ workspaceId: ws.id, title: text.slice(0, 90), description: text,
      source: "teams", sourceRef: String(body.conversation?.id ?? ""), actorLabel: `Teams ${body.from?.name ?? ""}`.trim(), labels: ["teams"] });
    return Response.json({ type: "message", text: `On it: **${key}** is drafting a plan from the codebase. ${appUrl}/w/${ws.slug}/t/${task.number}` });
  }

  return new Response("unknown integration", { status: 404 });
}
