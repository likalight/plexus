import { requireMember, route } from "@/lib/authz";
import { checkoutUrl, portalUrl } from "@/lib/billing";
import { stripeOn } from "@/lib/plans";

/** POST ?to=checkout|portal from Settings → Billing: sends an admin to Stripe. */
export const POST = route(async (req: Request, { params }: { params: Promise<{ ws: string }> }) => {
  const { ws: slug } = await params;
  const { ws, user } = await requireMember(slug, "admin");
  const appUrl = process.env.APP_URL ?? new URL(req.url).origin;
  if (!stripeOn()) return Response.redirect(`${appUrl}/w/${slug}/settings?tab=billing&error=${encodeURIComponent("Billing isn't set up on this deployment yet.")}`, 303);
  try {
    const to = new URL(req.url).searchParams.get("to") === "portal" ? await portalUrl(ws, appUrl) : await checkoutUrl(ws, user.email ?? null, appUrl);
    return Response.redirect(to, 303);
  } catch (e) {
    return Response.redirect(`${appUrl}/w/${slug}/settings?tab=billing&error=${encodeURIComponent((e as Error).message)}`, 303);
  }
});
