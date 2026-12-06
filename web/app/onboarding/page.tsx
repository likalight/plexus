import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, t } from "@/db";
import { pageUser } from "@/lib/authz";
import { Wizard } from "./wizard";
import { HOSTED } from "@/lib/sandbox";
import { githubToken } from "@/lib/github";
import { EVENT_NAME, EVENT_TOKEN_CAP, eventProviders } from "@/lib/event";

export default async function Onboarding({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await pageUser();
  const { new: fresh } = await searchParams;
  if (!fresh) {
    const [m] = await db.select({ slug: t.workspaces.slug }).from(t.members)
      .innerJoin(t.workspaces, eq(t.members.workspaceId, t.workspaces.id)).where(eq(t.members.userId, user.id)).limit(1);
    if (m) redirect(`/w/${m.slug}`);
  }
  const canCreateRepo = !!(await githubToken(user.id));
  return <Wizard name={user.name ?? ""} hosted={HOSTED} canCreateRepo={canCreateRepo}
    event={{ name: EVENT_NAME, providers: eventProviders(), cap: EVENT_TOKEN_CAP }} />;
}
