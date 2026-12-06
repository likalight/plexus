/** Stripe billing over the REST API: Checkout for upgrades, the customer portal for changes, a signed webhook for state. */
import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";

async function stripe(path: string, params: Record<string, string>) {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j?.error?.message ?? `Stripe ${r.status}`);
  return j;
}

export async function checkoutUrl(ws: typeof t.workspaces.$inferSelect, email: string | null, appUrl: string) {
  const s = await stripe("checkout/sessions", {
    mode: "subscription",
    "line_items[0][price]": process.env.STRIPE_PRICE_PRO!, "line_items[0][quantity]": "1",
    client_reference_id: ws.id, "metadata[workspace_id]": ws.id, "subscription_data[metadata][workspace_id]": ws.id,
    success_url: `${appUrl}/w/${ws.slug}/settings?tab=billing&upgraded=1`, cancel_url: `${appUrl}/w/${ws.slug}/settings?tab=billing`,
    allow_promotion_codes: "true",
    ...(ws.stripeCustomerId ? { customer: ws.stripeCustomerId } : email ? { customer_email: email } : {}),
  });
  return s.url as string;
}

export async function portalUrl(ws: typeof t.workspaces.$inferSelect, appUrl: string) {
  if (!ws.stripeCustomerId) throw new Error("No billing account yet");
  const s = await stripe("billing_portal/sessions", { customer: ws.stripeCustomerId, return_url: `${appUrl}/w/${ws.slug}/settings?tab=billing` });
  return s.url as string;
}

/** Stripe-Signature: t=timestamp,v1=hmac(secret, `${t}.${payload}`). Rejects anything older than 5 minutes. */
export function verifyStripe(payload: string, header: string | null, secret: string) {
  if (!header) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const ts = Number(parts.t);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300) return false;
  const want = createHmac("sha256", secret).update(`${ts}.${payload}`).digest("hex");
  const sigs = header.split(",").filter((p) => p.startsWith("v1=")).map((p) => p.slice(3));
  return sigs.some((s) => s.length === want.length && timingSafeEqual(Buffer.from(s), Buffer.from(want)));
}

type Obj = Record<string, unknown> & { metadata?: Record<string, string> };

/** Apply a Stripe event to the workspace it belongs to. */
export async function applyEvent(ev: { type: string; data: { object: Obj } }) {
  const o = ev.data.object;
  const wsId = o.metadata?.workspace_id ?? (o.client_reference_id as string | undefined);
  if (ev.type === "checkout.session.completed" && wsId) {
    await db.update(t.workspaces).set({ plan: "pro", stripeCustomerId: String(o.customer ?? "") || null, stripeSubscriptionId: String(o.subscription ?? "") || null })
      .where(eq(t.workspaces.id, wsId));
    return "upgraded";
  }
  if (ev.type.startsWith("customer.subscription.")) {
    const status = String(o.status ?? "");
    const active = ev.type !== "customer.subscription.deleted" && ["active", "trialing", "past_due"].includes(status);
    const where = wsId ? eq(t.workspaces.id, wsId) : eq(t.workspaces.stripeSubscriptionId, String(o.id));
    const end = Number(o.current_period_end ?? (o.items as { data?: { current_period_end?: number }[] } | undefined)?.data?.[0]?.current_period_end ?? 0);
    await db.update(t.workspaces).set({ plan: active ? "pro" : "free", stripeSubscriptionId: active ? String(o.id) : null, planRenewsAt: end ? new Date(end * 1000) : null }).where(where);
    return active ? "active" : "ended";
  }
  return "ignored";
}
