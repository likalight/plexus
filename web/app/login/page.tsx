import { redirect } from "next/navigation";
import { auth, signIn } from "@/auth";
import { Logo } from "@/components/logo";
import { EVENT_NAME } from "@/lib/event";

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next: raw } = await searchParams;
  // Only same-site paths, so a link can't bounce people to another site after sign-in.
  const next = raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\") ? raw : "/";
  const s = await auth();
  if (s?.user) redirect(next);
  const github = !!process.env.AUTH_GITHUB_ID;
  const google = !!process.env.AUTH_GOOGLE_ID;
  const email = !!(process.env.AUTH_RESEND_KEY && process.env.AUTH_EMAIL_FROM);
  const dev = process.env.DEV_LOGIN === "1" && !process.env.VERCEL && process.env.HOSTED !== "1";

  return (
    <main className="min-h-dvh grid place-items-center px-4">
      <div className="w-full max-w-sm">
        <Logo />
        <h1 className="mt-8 text-2xl font-semibold tracking-tight">Ship with your whole team</h1>
        <p className="mt-2 text-muted leading-relaxed">
          Describe a change, let agents plan and build it in a sandbox, and merge once an engineer approves.
        </p>
        <div className="mt-8 space-y-3">
          {github && (
            <form action={async () => { "use server"; await signIn("github", { redirectTo: next }); }}>
              <button className="btn-primary w-full h-10">Continue with GitHub</button>
            </form>
          )}
          {google && (
            <form action={async () => { "use server"; await signIn("google", { redirectTo: next }); }}>
              <button className="btn-secondary w-full h-10">Continue with Google</button>
            </form>
          )}
          {email && (
            <form className="flex gap-2" action={async (fd) => { "use server"; await signIn("resend", { email: String(fd.get("email") ?? ""), redirectTo: next }); }}>
              <label htmlFor="login-email" className="sr-only">Email</label>
              <input id="login-email" className="input flex-1" name="email" type="email" required placeholder="you@company.com" />
              <button className="btn-secondary h-9">Email me a link</button>
            </form>
          )}
          {(google || email) && github && <p className="text-[12px] text-faint">Sign in with GitHub to connect repos and open PRs. Everyone else can use Google or email.</p>}
          {dev && (
            <form className="card p-4 space-y-2"
              action={async (fd) => { "use server"; await signIn("dev", { email: fd.get("email"), name: fd.get("name"), redirectTo: next }); }}>
              <div className="label">Local dev login</div>
              <input className="input" name="name" placeholder="Your name" />
              <input className="input" name="email" type="email" required placeholder="you@school.edu" />
              <button className="btn-secondary w-full">Sign in</button>
              {!github && <p className="text-[12px] text-faint">Add AUTH_GITHUB_ID and AUTH_GITHUB_SECRET to enable GitHub sign-in and PRs.</p>}
            </form>
          )}
        </div>
        <p className="mt-10 text-[12px] text-faint">{EVENT_NAME ? `Plexus at ${EVENT_NAME}. Model credits are provided for your team.` : "Plexus is a student project. You bring your own model key."}</p>
      </div>
    </main>
  );
}

