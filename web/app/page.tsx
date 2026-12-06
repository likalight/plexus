import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { auth } from "@/auth";
import { db, t } from "@/db";
import { Landing } from "@/components/landing";

export default async function Home() {
  const s = await auth();
  if (!s?.user?.id) return <Landing />;
  const [m] = await db.select({ slug: t.workspaces.slug }).from(t.members)
    .innerJoin(t.workspaces, eq(t.members.workspaceId, t.workspaces.id))
    .where(and(eq(t.members.userId, s.user.id), eq(t.workspaces.archived, false))).limit(1);
  redirect(m ? `/w/${m.slug}` : "/onboarding");
}
