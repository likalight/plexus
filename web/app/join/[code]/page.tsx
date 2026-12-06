import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, t } from "@/db";
import { Logo } from "@/components/logo";
import { requireUser } from "@/lib/authz";
import { joinWithCode, type CollabResult } from "@/lib/join";

export const dynamic = "force-dynamic";

const NOTE: Record<CollabResult, string> = {
  invited: "GitHub has emailed you an invitation to the repo. Accept it so your builds can push and open pull requests.",
  already: "You already have access to the repo on GitHub.",
  failed: "We couldn't add you to the repo on GitHub. Ask the workspace owner to add you as a collaborator.",
  "no-github": "Sign in with GitHub, or ask the owner to add you to the repo, so your builds can push.",
  "no-repo": "",
};

export default async function Join({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ done?: string }> }) {
  const { code } = await params;
  const { done } = await searchParams;
  const [ws] = await db.select({ name: t.workspaces.name, slug: t.workspaces.slug, role: t.workspaces.joinRole, archived: t.workspaces.archived })
    .from(t.workspaces).where(eq(t.workspaces.joinCode, code));
  const s = await auth();

  async function join() {
    "use server";
    const user = await requireUser();
    const r = await joinWithCode(code, user);
    if (!r) redirect(`/join/${code}`);
    redirect(`/join/${code}?done=${r.collab}`);
  }

  return (
    <main className="min-h-dvh grid place-items-center px-4">
      <div className="w-full max-w-sm">
        <Logo />
        {!ws || ws.archived ? (
          <>
            <h1 className="mt-8 text-2xl tracking-tight">This link doesn&apos;t work</h1>
            <p className="mt-2 text-muted leading-relaxed">It may have been turned off or replaced. Ask your team for a new one.</p>
          </>
        ) : done ? (
          <>
            <h1 className="mt-8 text-2xl tracking-tight">You&apos;re in {ws.name}</h1>
            {NOTE[done as CollabResult] && <p className="mt-2 text-muted leading-relaxed">{NOTE[done as CollabResult]}</p>}
            <div className="card p-4 mt-6">
              <div className="text-[14px]">Next: connect your laptop</div>
              <p className="mt-1 text-[12.5px] text-muted leading-relaxed">If you have Claude Code or Codex, one command links your own Claude or ChatGPT plan, and your tasks run on it.</p>
              <Link href={`/w/${ws.slug}/settings?tab=you`} className="btn-secondary mt-3">Connect my laptop</Link>
            </div>
            <Link href={`/w/${ws.slug}`} className="btn-primary w-full h-10 mt-6">Open the workspace</Link>
          </>
        ) : (
          <>
            <h1 className="mt-8 text-2xl tracking-tight">Join {ws.name}</h1>
            <p className="mt-2 text-muted leading-relaxed">
              Work with your team and its agents on the same tasks, previews and pull requests. You&apos;ll join as {ws.role === "builder" ? "a" : "an"} <span className="text-text">{ws.role}</span>.
            </p>
            {s?.user ? (
              <form action={join} className="mt-8"><button className="btn-primary w-full h-10">Join the team</button></form>
            ) : (
              <Link href={`/login?next=${encodeURIComponent(`/join/${code}`)}`} className="btn-primary w-full h-10 mt-8">Sign in to join</Link>
            )}
          </>
        )}
      </div>
    </main>
  );
}
