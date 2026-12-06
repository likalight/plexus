import { applyEvent, verifyStripe } from "@/lib/billing";

/** Stripe webhook: checkout.session.completed and customer.subscription.* keep each workspace's plan current. */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return new Response("billing not configured", { status: 404 });
  const raw = await req.text();
  if (!verifyStripe(raw, req.headers.get("stripe-signature"), secret)) return new Response("bad signature", { status: 400 });
  const result = await applyEvent(JSON.parse(raw));
  return Response.json({ received: true, result });
}
