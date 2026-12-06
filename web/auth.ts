import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import Resend from "next-auth/providers/resend";
import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { and, eq } from "drizzle-orm";
import { db, t } from "@/db";

const providers = [];
if (process.env.AUTH_GITHUB_ID) {
  // repo scope: agents push branches and open PRs as the signed-in user.
  // Linking by email lets someone invited by email sign in with GitHub. GitHub only exposes verified emails.
  providers.push(GitHub({ authorization: { params: { scope: "read:user user:email repo" } }, allowDangerousEmailAccountLinking: true }));
}
// Google and email links are optional: each turns on when its keys are set.
if (process.env.AUTH_GOOGLE_ID) providers.push(Google({ allowDangerousEmailAccountLinking: true }));
if (process.env.AUTH_RESEND_KEY && process.env.AUTH_EMAIL_FROM) providers.push(Resend({ from: process.env.AUTH_EMAIL_FROM }));
// Never on a hosted deployment: anyone could sign in as anyone.
if (process.env.DEV_LOGIN === "1" && !process.env.VERCEL && process.env.HOSTED !== "1") {
  // Local-only login so the app can be tried without a GitHub OAuth app.
  providers.push(
    Credentials({
      id: "dev",
      name: "Dev login",
      credentials: { email: { label: "Email" }, name: { label: "Name" } },
      async authorize(c) {
        const email = String(c?.email ?? "").trim().toLowerCase();
        if (!email.includes("@")) return null;
        const name = String(c?.name ?? "").trim() || email.split("@")[0];
        const [u] = await db.select().from(t.users).where(eq(t.users.email, email));
        if (u) return { id: u.id, email: u.email, name: u.name };
        const [n] = await db.insert(t.users).values({ email, name }).returning();
        return { id: n.id, email: n.email, name: n.name };
      },
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: DrizzleAdapter(db, {
    usersTable: t.users,
    accountsTable: t.accounts,
    sessionsTable: t.sessions,
    verificationTokensTable: t.verificationTokens,
  }),
  // JWT sessions so the credentials provider works alongside OAuth.
  session: { strategy: "jwt" },
  providers,
  pages: { signIn: "/login" },
  events: {
    // Someone invited by GitHub username has an account row with no token yet: store it on first sign-in.
    async signIn({ user, account, profile }) {
      if (account?.provider !== "github" || !account.access_token || !user.id) return;
      await db.update(t.accounts).set({ access_token: account.access_token, scope: account.scope, token_type: account.token_type })
        .where(and(eq(t.accounts.provider, "github"), eq(t.accounts.providerAccountId, account.providerAccountId)));
      const [u] = await db.select().from(t.users).where(eq(t.users.id, user.id));
      if (u && (!u.email || !u.image)) {
        const email = (profile?.email as string | undefined)?.toLowerCase();
        const taken = email && !u.email ? (await db.select({ id: t.users.id }).from(t.users).where(eq(t.users.email, email)))[0] : undefined;
        await db.update(t.users).set({ ...(!u.email && email && !taken ? { email } : {}), ...(!u.image && profile?.avatar_url ? { image: String(profile.avatar_url) } : {}),
          ...(profile?.name ? { name: String(profile.name) } : {}) }).where(eq(t.users.id, u.id));
      }
    },
  },
  callbacks: {
    jwt({ token, user }) {
      if (user?.id) token.uid = user.id;
      return token;
    },
    session({ session, token }) {
      if (token.uid) session.user.id = token.uid as string;
      return session;
    },
  },
});

export { githubToken } from "@/lib/github";
