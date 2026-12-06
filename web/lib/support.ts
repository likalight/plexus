/**
 * Support and product memory.
 *
 * A ticket comes in (app, help widget, email, Slack). Triage checks product memory first: if a verified answer
 * fits, it drafts a reply from it. If not, a read-only agent investigates in the repo's sandbox and reports a
 * customer reply plus an engineering report. A bug can be escalated to a task in one click; when that task
 * merges, replies are drafted for every linked ticket and memory learns the new behaviour, re-checking any
 * answer whose code the change touched.
 */
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, pool, t } from "@/db";
import { chat, splitModel, type Block, type Tool } from "./llm";
import { decrypt, decryptJson } from "./crypto";
import { createTask } from "./tasks";
import { isCliModel } from "./engines";
import { isAuto, route } from "./routing";
import { audit } from "./audit";

type Ticket = typeof t.tickets.$inferSelect;
type Answer = typeof t.answers.$inferSelect;
type Ws = typeof t.workspaces.$inferSelect;

export const STATUSES = ["new", "investigating", "escalated", "waiting", "solved"] as const;
export const STATUS_LABEL: Record<string, string> = { new: "New", investigating: "Investigating", escalated: "Escalated", waiting: "Waiting on customer", solved: "Solved" };
export const supKey = (n: number) => `SUP-${n}`;
const APP_URL = () => process.env.APP_URL ?? "http://localhost:3000";

/* ---------------- Tickets ---------------- */

export async function createTicket(input: {
  workspaceId: string; subject: string; body: string; channel: string;
  customerName?: string | null; customerEmail?: string | null; customerOrg?: string | null;
  sourceRef?: string | null; userId?: string | null;
}) {
  const ticket = await db.transaction(async (tx) => {
    const [ws] = await tx.update(t.workspaces).set({ supportCounter: sql`${t.workspaces.supportCounter} + 1` })
      .where(eq(t.workspaces.id, input.workspaceId)).returning();
    const [tk] = await tx.insert(t.tickets).values({
      workspaceId: ws.id, number: ws.supportCounter, subject: input.subject.slice(0, 200), channel: input.channel,
      customerName: input.customerName?.slice(0, 120) || null, customerEmail: input.customerEmail?.slice(0, 200).toLowerCase() || null,
      customerOrg: input.customerOrg?.slice(0, 120) || null, sourceRef: input.sourceRef ?? null, triageStatus: "queued",
    }).returning();
    await tx.insert(t.ticketMessages).values({ ticketId: tk.id, author: "customer", body: input.body.slice(0, 20000), userId: input.userId ?? null });
    return tk;
  });
  return ticket;
}

/** A customer's follow-up on an existing ticket. Reopens it and re-triages if it was waiting or solved. */
export async function addCustomerMessage(ticket: Ticket, body: string) {
  await db.insert(t.ticketMessages).values({ ticketId: ticket.id, author: "customer", body: body.slice(0, 20000) });
  const reopen = ticket.status === "waiting" || ticket.status === "solved";
  await db.update(t.tickets).set({ updatedAt: new Date(), ...(reopen ? { status: "new", solvedAt: null } : {}) }).where(eq(t.tickets.id, ticket.id));
}

export async function ticketThread(ticketId: string, includeInternal = true) {
  const rows = await db.select().from(t.ticketMessages).where(eq(t.ticketMessages.ticketId, ticketId)).orderBy(t.ticketMessages.createdAt);
  return includeInternal ? rows : rows.filter((m) => !m.internal);
}

async function note(ticketId: string, body: string) {
  await db.insert(t.ticketMessages).values({ ticketId, author: "system", body, internal: true });
}

/* ---------------- Product memory ---------------- */

/** Search verified (and stale) answers. Any word can match; best matches first. */
export async function searchAnswers(workspaceId: string, text: string, limit = 5, opts: { includeStale?: boolean } = {}) {
  const words = [...new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 30);
  if (!words.length) return [] as (Answer & { rank: number })[];
  const q = words.join(" | ");
  const statuses = opts.includeStale === false ? ["verified"] : ["verified", "stale", "checking"];
  const { rows } = await pool.query(`
    select a.*, ts_rank(to_tsvector('english', a.question || ' ' || a.answer), to_tsquery('english', $2)) as rank
    from answers a
    where a.workspace_id = $1 and a.status = any($3)
      and to_tsvector('english', a.question || ' ' || a.answer) @@ to_tsquery('english', $2)
    order by rank desc limit $4`, [workspaceId, q, statuses, limit]).catch(() => ({ rows: [] as Record<string, unknown>[] }));
  return rows.map((r) => ({
    id: r.id, workspaceId: r.workspace_id, question: r.question, answer: r.answer, status: r.status, sources: r.sources, dependsOn: r.depends_on,
    verifiedAt: r.verified_at, note: r.note, uses: r.uses, checkTaskId: r.check_task_id, createdBy: r.created_by, createdAt: r.created_at, updatedAt: r.updated_at,
    rank: Number(r.rank),
  })) as (Answer & { rank: number })[];
}

export async function saveAnswer(input: { workspaceId: string; question: string; answer: string; sources: t.AnswerSource[]; dependsOn: string[]; userId?: string | null }) {
  const [a] = await db.insert(t.answers).values({
    workspaceId: input.workspaceId, question: input.question.slice(0, 400), answer: input.answer.slice(0, 4000), status: "verified",
    sources: input.sources.slice(0, 12), dependsOn: [...new Set(input.dependsOn.map(cleanPath).filter(Boolean))].slice(0, 30),
    verifiedAt: new Date(), createdBy: input.userId ?? null,
  }).returning();
  return a;
}

const cleanPath = (p: string) => p.trim().replace(/^\.?\//, "").replace(/[:#].*$/, "");

/** Files a diff touches. */
export function diffFiles(diff: string | null | undefined) {
  return [...new Set([...(diff ?? "").matchAll(/^diff --git a\/(.+?) b\//gm)].map((m) => m[1]))];
}

/**
 * A merged change touched these files: answers that depend on any of them are stale until an agent re-checks them.
 * Returns how many were marked.
 */
export async function markStale(workspaceId: string, files: string[], because: string, exceptId?: string) {
  if (!files.length) return 0;
  const all = await db.select().from(t.answers).where(and(eq(t.answers.workspaceId, workspaceId), inArray(t.answers.status, ["verified", "checking"])));
  const hit = all.filter((a) => a.id !== exceptId && a.dependsOn.some((d) => files.some((f) => f === d || f.startsWith(d.replace(/\/?$/, "/")) || d.startsWith(f))));
  for (const a of hit) {
    await db.update(t.answers).set({ status: "stale", note: `${because} changed code this answer depends on.`, updatedAt: new Date() }).where(eq(t.answers.id, a.id));
    await recheckAnswer(a);
  }
  return hit.length;
}

/** Ask a read-only agent to check an answer against today's code. */
export async function recheckAnswer(a: Answer, userId?: string | null) {
  const body = [
    "Check whether this answer about the product is still true in today's code. Read the code it depends on (and anything else you need).",
    `QUESTION: ${a.question}`, `ANSWER ON FILE: ${a.answer}`,
    a.dependsOn.length ? `DEPENDS ON: ${a.dependsOn.join(", ")}` : "",
  ].filter(Boolean).join("\n\n");
  const { task } = await createTask({ workspaceId: a.workspaceId, title: `Memory check: ${a.question}`.slice(0, 200), description: body, kind: "memory",
    labels: ["memory"], source: "memory", sourceRef: a.id, createdBy: userId ?? null, actorLabel: "memory" });
  await db.update(t.answers).set({ status: a.status === "verified" ? "checking" : a.status, checkTaskId: task.id, updatedAt: new Date() }).where(eq(t.answers.id, a.id));
}

/** Verified answers worth showing an agent about to work on this text. */
export async function memoryForPrompt(workspaceId: string, text: string, limit = 5) {
  const rows = (await searchAnswers(workspaceId, text, limit)).filter((a) => a.status === "verified");
  if (!rows.length) return "";
  return `## Product memory (verified answers; cite one when you rely on it)\n${rows.map((a) => `- [memory:${a.id.slice(0, 8)}] Q: ${a.question}\n  A: ${a.answer}`).join("\n")}`;
}

/* ---------------- Models ---------------- */

/** An API model for quick, tool-less calls (triage, reply drafts): never a CLI agent. Null means use the offline rules. */
export async function quickModel(ws: Ws): Promise<{ model: string; key: string | null } | null> {
  const candidates = [
    ws.rules?.routing?.own, ws.rules?.routing?.frontier,
    isAuto(ws.defaultModel) ? route(ws.rules?.routing, "ask", null, ws.defaultModel).model : ws.defaultModel,
  ].filter((m): m is string => !!m && !isAuto(m) && !isCliModel(m));
  const keys = await db.select().from(t.modelKeys).where(eq(t.modelKeys.workspaceId, ws.id));
  for (const m of candidates) {
    const { provider } = splitModel(m);
    if (provider === "mock") return { model: m, key: null };
    const k = keys.find((x) => x.provider === provider);
    if (k) return { model: m, key: decrypt(k.keyEnc) };
  }
  const fallback: Record<string, string> = { anthropic: "anthropic:claude-haiku-5-5", openai: "openai:gpt-5-mini", openrouter: "openrouter:anthropic/claude-haiku-5-5" };
  for (const p of Object.keys(fallback)) {
    const k = keys.find((x) => x.provider === p);
    if (k) return { model: fallback[p], key: decrypt(k.keyEnc) };
  }
  return null;
}

async function callTool(ws: Ws, system: string, user: string, tool: Tool): Promise<Record<string, unknown> | null> {
  const m = await quickModel(ws);
  if (!m || splitModel(m.model).provider === "mock") return null;
  const res = await chat({ modelId: m.model, apiKey: m.key, system, tools: [tool], maxTokens: 1500, messages: [{ role: "user", content: [{ type: "text", text: user }] }] });
  const call = res.content.find((b) => b.type === "tool_use") as Extract<Block, { type: "tool_use" }> | undefined;
  return call?.input ?? null;
}

/* ---------------- Triage ---------------- */

const TRIAGE_TOOL: Tool = {
  name: "submit_triage", description: "Classify the ticket and say whether a memory answer or an open ticket already covers it.",
  input_schema: { type: "object", properties: {
    category: { type: "string", enum: ["question", "bug", "feature", "billing", "other"] },
    severity: { type: "string", enum: ["low", "medium", "high", "critical"], description: "critical = data loss or everyone blocked; high = a main flow broken; medium = a workaround exists; low = a question or cosmetic." },
    summary: { type: "string", description: "One plain sentence: what the customer needs." },
    answer_id: { type: "string", description: "The id of a memory answer that fully answers the ticket, or empty." },
    duplicate_of: { type: "string", description: "The id of an open ticket about the same problem, or empty." },
    reply: { type: "string", description: "When answer_id is set: a short, friendly reply to the customer built only from that answer. No code, file names or internal names." },
  }, required: ["category", "severity", "summary"] },
};

/** Claim one ticket waiting for triage. */
export async function claimTriage(): Promise<Ticket | null> {
  const { rows } = await pool.query(`
    update tickets set triage_status = 'running', triage_attempts = triage_attempts + 1, triage_heartbeat = now()
    where id = (select id from tickets where triage_status = 'queued'
                   or (triage_status = 'running' and triage_heartbeat < now() - interval '3 minutes' and triage_attempts < 3)
                order by created_at limit 1 for update skip locked)
    returning id`);
  if (!rows[0]) return null;
  const [tk] = await db.select().from(t.tickets).where(eq(t.tickets.id, rows[0].id));
  return tk;
}

export async function runTriage(tk: Ticket) {
  try {
    const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, tk.workspaceId));
    const thread = await ticketThread(tk.id, false);
    const text = `${tk.subject}\n${thread.filter((m) => m.author === "customer").map((m) => m.body).join("\n")}`;
    const candidates = await searchAnswers(ws.id, text, 4);
    const open = (await openSimilar(ws.id, tk.id, text)).slice(0, 4);

    let out = await callTool(ws,
      "You triage customer support tickets for a software product. Use only the memory answers and open tickets given; never invent product facts.",
      [`TICKET ${supKey(tk.number)} from ${tk.customerName ?? "a customer"}${tk.customerOrg ? ` (${tk.customerOrg})` : ""}:\n${text}`,
        candidates.length ? `MEMORY ANSWERS:\n${candidates.map((a) => `- id=${a.id} [${a.status}] Q: ${a.question} A: ${a.answer}`).join("\n")}` : "MEMORY ANSWERS: none",
        open.length ? `OPEN TICKETS:\n${open.map((o) => `- id=${o.id} ${supKey(o.number)} [${o.status}] ${o.subject}`).join("\n")}` : "OPEN TICKETS: none"].join("\n\n"),
      TRIAGE_TOOL);
    if (!out) out = offlineTriage(text, candidates, open);

    const SEV = ["low", "medium", "high", "critical"];
    const answer = candidates.find((a) => a.id === out!.answer_id) ?? null;
    const dup = open.find((o) => o.id === out!.duplicate_of) ?? null;
    const triage: t.TicketTriage = { summary: String(out.summary ?? "").slice(0, 300), answerId: answer?.id ?? null, duplicateOf: dup?.id ?? null, confidence: answer ? 0.8 : 0 };
    const set: Partial<Ticket> = {
      category: String(out.category ?? "other"), severity: (SEV.includes(String(out.severity)) ? out.severity : "low") as t.Severity,
      triage, triageStatus: "done", updatedAt: new Date(),
    };
    if (answer) {
      set.draftReply = String(out.reply || replyFromAnswer(tk, answer)).slice(0, 4000);
      await note(tk.id, `Triage: memory has a matching answer${answer.status === "verified" ? "" : " (being re-checked against the code)"}. A reply is drafted from it.`);
    } else if (dup) {
      set.duplicateOfId = dup.id;
      if (dup.taskId) { set.status = "escalated"; set.taskId = dup.taskId; }
      await note(tk.id, `Triage: same problem as ${supKey(dup.number)}${dup.taskId ? ", which engineering is already fixing. Linked to that task." : "."}`);
    }
    await db.update(t.tickets).set(set).where(eq(t.tickets.id, tk.id));
    // No answer on file and not a known problem: an agent looks into it.
    if (!answer && !(dup && dup.taskId)) await investigate({ ...tk, ...set } as Ticket, null);
  } catch (e) {
    await db.update(t.tickets).set({ triageStatus: tk.triageAttempts >= 3 ? "failed" : "queued" }).where(eq(t.tickets.id, tk.id));
    await note(tk.id, `Triage failed: ${(e as Error).message.slice(0, 300)}`);
  }
}

async function openSimilar(workspaceId: string, exceptId: string, text: string) {
  const words = [...new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].slice(0, 30);
  if (!words.length) return [];
  const { rows } = await pool.query(`
    select k.id, k.number, k.subject, k.status, k.task_id from tickets k
    where k.workspace_id = $1 and k.id <> $2 and k.status <> 'solved' and k.created_at > now() - interval '45 days'
      and to_tsvector('english', k.subject) @@ to_tsquery('english', $3)
    order by ts_rank(to_tsvector('english', k.subject), to_tsquery('english', $3)) desc limit 5`, [workspaceId, exceptId, words.join(" | ")]).catch(() => ({ rows: [] }));
  return rows.map((r: { id: string; number: number; subject: string; status: string; task_id: string | null }) => ({ id: r.id, number: r.number, subject: r.subject, status: r.status, taskId: r.task_id }));
}

/** Offline rules when no model is available: keywords for the category, strong word overlap for matches. */
function offlineTriage(text: string, candidates: (Answer & { rank: number })[], open: { id: string; subject: string }[]) {
  const s = text.toLowerCase();
  const category = /\b(bug|broken|error|crash|greyed|grayed|doesn'?t work|not working|fails?)\b/.test(s) ? "bug"
    : /\b(invoice|billing|charge|refund|plan|price)\b/.test(s) ? "billing" : /\b(feature|could you add|would be great|request)\b/.test(s) ? "feature" : "question";
  const STOP = new Set("the and for you can our are was were with that this from have has not but how what when why who does did into your about there their them then than its it's out get got use using also just like need want".split(" "));
  const words = (x: string) => new Set((x.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !STOP.has(w)));
  const mine = words(s);
  // How much of the other text this ticket covers: most of a stored question must appear, and at least two words.
  const overlap = (a: string) => { const w = words(a); const hits = [...w].filter((x) => mine.has(x)).length; return hits >= 2 ? hits / Math.max(w.size, 1) : 0; };
  const best = candidates.find((a) => overlap(a.question) >= 0.7);
  const dup = open.find((o) => overlap(o.subject) >= 0.7);
  return {
    category, severity: category === "bug" ? "high" : "low", summary: text.split("\n")[0].slice(0, 200),
    answer_id: best?.id ?? "", duplicate_of: dup?.id ?? "", reply: "",
  } as Record<string, unknown>;
}

function replyFromAnswer(tk: Ticket, a: Answer) {
  const first = tk.customerName?.split(/\s+/)[0];
  return `Hi${first ? ` ${first}` : ""},\n\n${a.answer}\n\nLet me know if that doesn't cover it.`;
}

/* ---------------- Investigation ---------------- */

export async function investigate(tk: Ticket, userId: string | null) {
  const thread = await ticketThread(tk.id, false);
  const body = [
    `SUPPORT TICKET ${supKey(tk.number)} from ${tk.customerName ?? "a customer"}${tk.customerOrg ? ` at ${tk.customerOrg}` : ""} via ${tk.channel}.`,
    `SUBJECT: ${tk.subject}`,
    thread.map((m) => `[${m.author}] ${m.body}`).join("\n\n"),
  ].join("\n\n");
  const { task } = await createTask({ workspaceId: tk.workspaceId, title: `${supKey(tk.number)}: ${tk.subject}`.slice(0, 200), description: body,
    kind: "support", labels: ["support"], source: "support", sourceRef: tk.id, createdBy: userId, actorLabel: "support" });
  await db.update(t.tickets).set({ investigationTaskId: task.id, status: "investigating", updatedAt: new Date() }).where(eq(t.tickets.id, tk.id));
  await note(tk.id, "An agent is investigating in a read-only copy of the code.");
  return task;
}

/** Called by the investigation agent when it finishes. */
export async function finishInvestigation(taskId: string, inv: t.Investigation) {
  const [tk] = await db.select().from(t.tickets).where(eq(t.tickets.investigationTaskId, taskId));
  if (!tk) return;
  await db.update(t.tickets).set({
    investigation: inv, draftReply: inv.customerReply.slice(0, 4000), status: "new", updatedAt: new Date(),
    category: inv.verdict === "bug" ? "bug" : inv.verdict === "feature" ? "feature" : tk.category,
    severity: inv.severity ?? tk.severity,
  }).where(eq(t.tickets.id, tk.id));
  const what = { answered: "found the answer", bug: "reproduced a bug", feature: "found this isn't supported yet", needs_info: "needs more information from the customer" }[inv.verdict];
  await note(tk.id, `Investigation finished: it ${what}. A reply is drafted${inv.verdict === "bug" ? "; escalate to send it to engineering" : ""}.`);
}

/** Called when a memory re-check finishes. */
export async function finishRecheck(taskId: string, r: { stillTrue: boolean; answer?: string; dependsOn?: string[]; note?: string }) {
  const [a] = await db.select().from(t.answers).where(eq(t.answers.checkTaskId, taskId));
  if (!a) return;
  await db.update(t.answers).set({
    status: r.stillTrue ? "verified" : r.answer ? "verified" : "outdated",
    answer: !r.stillTrue && r.answer ? r.answer.slice(0, 4000) : a.answer,
    dependsOn: r.dependsOn?.length ? [...new Set(r.dependsOn.map(cleanPath))].slice(0, 30) : a.dependsOn,
    verifiedAt: r.stillTrue || r.answer ? new Date() : a.verifiedAt,
    note: r.stillTrue ? null : r.answer ? `Corrected by a re-check: ${r.note ?? "the behaviour changed"}` : (r.note ?? "No longer true and no corrected answer."),
    updatedAt: new Date(),
  }).where(eq(t.answers.id, a.id));
}

/* ---------------- Escalation and the loop ---------------- */

export async function escalate(tk: Ticket, user: { id: string; name: string | null; email: string | null }) {
  if (tk.taskId) return tk.taskId;
  const inv = tk.investigation;
  const thread = await ticketThread(tk.id, false);
  const description = [
    `From support ticket ${supKey(tk.number)} (${tk.customerName ?? "customer"}${tk.customerOrg ? `, ${tk.customerOrg}` : ""}).`,
    `Customer said:\n${thread.filter((m) => m.author === "customer").map((m) => `> ${m.body.replace(/\n/g, "\n> ")}`).join("\n\n")}`,
    inv ? `What the investigation found:\n${inv.engineering}` : "",
    inv?.steps.length ? `Steps to reproduce:\n${inv.steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "",
    inv?.files.length ? `Relevant files: ${inv.files.join(", ")}` : "",
    inv?.steps.length ? "Start by turning the reproduction into a failing test, then fix it." : "",
  ].filter(Boolean).join("\n\n");
  const title = inv?.verdict === "bug" ? `Fix: ${tk.subject}` : tk.subject;
  const { task, key } = await createTask({ workspaceId: tk.workspaceId, title: title.slice(0, 200), description, createdBy: user.id,
    actorLabel: user.name ?? user.email ?? "support", source: "support", sourceRef: tk.id, labels: ["support"], priority: tk.severity === "critical" || tk.severity === "high" ? "high" : "medium" });
  const dupes = await db.select({ id: t.tickets.id }).from(t.tickets).where(eq(t.tickets.duplicateOfId, tk.id));
  await db.update(t.tickets).set({ taskId: task.id, status: "escalated", updatedAt: new Date() }).where(inArray(t.tickets.id, [tk.id, ...dupes.map((d) => d.id)]));
  await note(tk.id, `Escalated to ${key} by ${user.name ?? user.email}.`);
  await audit({ workspaceId: tk.workspaceId, actorId: user.id, actorLabel: user.name ?? user.email ?? "someone", action: "ticket.escalated", taskId: task.id, meta: { ticket: supKey(tk.number) } });
  return task.id;
}

/**
 * A task merged. Draft "it's fixed" replies on every ticket waiting on it, teach memory what changed,
 * and re-check answers that depend on the code the change touched.
 */
export async function onTaskMerged(taskId: string) {
  const [task] = await db.select().from(t.tasks).where(eq(t.tasks.id, taskId));
  if (!task || task.kind !== "change") return;
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, task.workspaceId));
  const files = diffFiles(task.lastDiff);
  const key = `${ws.taskPrefix}-${task.number}`;
  const waiting = await db.select().from(t.tickets).where(and(eq(t.tickets.taskId, taskId), ne(t.tickets.status, "solved")));
  let learned: Answer | null = null;
  if (waiting.length) {
    const lead = waiting.find((w) => w.investigation) ?? waiting[0];
    const fixed = (await callTool(ws, "You write short, plain customer-facing notes about a fix. No code, file names or internal names.",
      `The team just shipped "${task.title}" for this customer problem: "${lead.subject}". Write one sentence stating how the product behaves now, as a fact (for product memory), and a short friendly reply telling the customer it's fixed.`,
      { name: "submit", description: "Submit the fact and the reply.", input_schema: { type: "object", properties: { fact: { type: "string" }, reply: { type: "string" } }, required: ["fact", "reply"] } }));
    const fact = String(fixed?.fact ?? `Fixed: ${lead.subject}.`);
    for (const w of waiting) {
      const first = w.customerName?.split(/\s+/)[0];
      const reply = fixed?.reply ? String(fixed.reply).replace(/^Hi[^,\n]*,/, `Hi${first ? ` ${first}` : ""},`)
        : `Hi${first ? ` ${first}` : ""},\n\nGood news: the problem you reported ("${w.subject}") is fixed. Thanks for flagging it with such clear details.`;
      await db.update(t.tickets).set({ draftReply: reply.slice(0, 4000), status: "new", updatedAt: new Date() }).where(eq(t.tickets.id, w.id));
      await note(w.id, `${key} was merged. A reply telling the customer it's fixed is drafted.`);
    }
    learned = await saveAnswer({
      workspaceId: ws.id, question: lead.subject, answer: fact, dependsOn: files,
      sources: [
        { kind: "ticket", label: `${supKey(lead.number)}${waiting.length > 1 ? ` (+${waiting.length - 1} more)` : ""}` },
        { kind: "task", label: `${key}: ${task.title}` },
        ...(task.prUrl ? [{ kind: "pr" as const, label: `PR #${task.prNumber}`, href: task.prUrl }] : []),
      ],
    });
  }
  await markStale(ws.id, files, key, learned?.id);
}

/* ---------------- Replies ---------------- */

type EmailCfg = { resendKey?: string; from?: string };
type SlackCfg = { botToken?: string };

/** Send a reply to the customer through the channel the ticket came in on. Returns how it was delivered. */
export async function sendReply(tk: Ticket, body: string, user: { id: string; name: string | null; email: string | null }, opts: { solve?: boolean; saveToMemory?: boolean } = {}) {
  const [ws] = await db.select().from(t.workspaces).where(eq(t.workspaces.id, tk.workspaceId));
  let delivered = "widget";
  if (tk.channel === "email" && tk.customerEmail) {
    const [integ] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, "email")));
    const cfg = integ ? decryptJson<EmailCfg>(integ.configEnc, {}) : {};
    if (cfg.resendKey && cfg.from) {
      const r = await fetch("https://api.resend.com/emails", {
        method: "POST", headers: { authorization: `Bearer ${cfg.resendKey}`, "content-type": "application/json" },
        body: JSON.stringify({ from: cfg.from, to: [tk.customerEmail], subject: `Re: ${tk.subject} [${supKey(tk.number)}]`, text: body,
          ...(tk.sourceRef ? { headers: { "In-Reply-To": tk.sourceRef, References: tk.sourceRef } } : {}) }),
      }).catch(() => null);
      if (!r?.ok) throw new Error("The email didn't send. Check the outgoing email settings in Settings → Support.");
      delivered = "email";
    } else delivered = "none";
  } else if (tk.channel === "slack" && tk.sourceRef?.includes(":")) {
    const [integ] = await db.select().from(t.integrations).where(and(eq(t.integrations.workspaceId, ws.id), eq(t.integrations.kind, "slack")));
    const cfg = integ ? decryptJson<SlackCfg>(integ.configEnc, {}) : {};
    const [channel, ts] = tk.sourceRef.split(":");
    if (cfg.botToken) {
      await fetch("https://slack.com/api/chat.postMessage", {
        method: "POST", headers: { authorization: `Bearer ${cfg.botToken}`, "content-type": "application/json" },
        body: JSON.stringify({ channel, thread_ts: ts, text: body }),
      }).catch(() => {});
      delivered = "slack";
    } else delivered = "none";
  }
  await db.insert(t.ticketMessages).values({ ticketId: tk.id, author: "team", userId: user.id, body: body.slice(0, 20000), delivered });
  await db.update(t.tickets).set({
    status: opts.solve ? "solved" : "waiting", draftReply: null, updatedAt: new Date(),
    firstResponseAt: tk.firstResponseAt ?? new Date(), solvedAt: opts.solve ? new Date() : null,
  }).where(eq(t.tickets.id, tk.id));
  if (tk.triage?.answerId) await db.update(t.answers).set({ uses: sql`${t.answers.uses} + 1` }).where(eq(t.answers.id, tk.triage.answerId));
  if (opts.saveToMemory && tk.investigation?.answer && !tk.triage?.answerId) {
    const a = tk.investigation.answer;
    await saveAnswer({ workspaceId: ws.id, question: a.question, answer: a.answer, dependsOn: a.dependsOn, userId: user.id,
      sources: [{ kind: "ticket", label: supKey(tk.number) }, { kind: "code", label: `${a.dependsOn.length} file${a.dependsOn.length === 1 ? "" : "s"} checked by the investigation` }] });
  }
  return delivered;
}

/* ---------------- Numbers ---------------- */

export async function supportStats(workspaceId: string) {
  const { rows } = await pool.query(`
    select
      count(*) filter (where status = 'solved')::int as solved,
      count(*) filter (where status = 'solved' and task_id is null)::int as solved_without_eng,
      count(*) filter (where task_id is not null)::int as became_tasks,
      count(*) filter (where status <> 'solved')::int as open,
      percentile_cont(0.5) within group (order by extract(epoch from (first_response_at - created_at))) filter (where first_response_at is not null) as median_first_s
    from tickets where workspace_id = $1 and created_at > now() - interval '30 days'`, [workspaceId]);
  const r = rows[0];
  return {
    solved: r.solved as number, open: r.open as number, becameTasks: r.became_tasks as number,
    withoutEngineer: r.solved ? Math.round((r.solved_without_eng / r.solved) * 100) : null,
    medianFirstS: r.median_first_s == null ? null : Math.round(Number(r.median_first_s)),
  };
}

export async function supportToken(ws: Ws) {
  if (ws.supportToken) return ws.supportToken;
  const tok = crypto.randomUUID().replace(/-/g, "");
  const [w] = await db.update(t.workspaces).set({ supportToken: tok }).where(and(eq(t.workspaces.id, ws.id), isNull(t.workspaces.supportToken))).returning();
  if (w) return tok;
  const [cur] = await db.select({ s: t.workspaces.supportToken }).from(t.workspaces).where(eq(t.workspaces.id, ws.id));
  return cur.s!;
}

export const helpUrl = (token: string) => `${APP_URL()}/help/${token}`;
export const inboundEmailUrl = (token: string) => `${APP_URL()}/api/support/${token}/email`;


/* ---------------- Public intake ---------------- */

export async function workspaceBySupportToken(token: string) {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const [ws] = await db.select().from(t.workspaces).where(and(eq(t.workspaces.supportToken, token), eq(t.workspaces.archived, false)));
  return ws ?? null;
}

/** Tickets from the outside world: capped per workspace per day so a script can't flood the queue or the agents. */
export async function publicTicket(ws: Ws, f: { subject?: string; body: string; name?: string; email?: string; org?: string; channel: string; sourceRef?: string | null }) {
  const body = f.body.trim();
  if (body.length < 5) throw new Error("Please describe what you need.");
  const { rows } = await pool.query(`select count(*)::int as n from tickets where workspace_id = $1 and channel = $2 and created_at > now() - interval '1 day'`, [ws.id, f.channel]);
  if (rows[0].n >= Number(process.env.SUPPORT_DAILY_CAP ?? 300)) throw new Error("We're receiving a lot of requests right now. Please try again later.");
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) throw new Error("That email address doesn't look right.");
  const subject = (f.subject?.trim() || body.split("\n")[0]).slice(0, 140);
  return createTicket({ workspaceId: ws.id, subject, body, channel: f.channel, customerName: f.name, customerEmail: f.email, customerOrg: f.org, sourceRef: f.sourceRef });
}
