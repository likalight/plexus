import { notFound } from "next/navigation";
import { pool } from "@/db";
import { pageUser } from "@/lib/authz";
import { Logo } from "@/components/logo";

/** Company analytics for the people who run this deployment (OWNER_EMAILS). Everyone else gets a 404. */
export default async function Admin() {
  const user = await pageUser();
  const owners = (process.env.OWNER_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!user?.email || !owners.includes(user.email.toLowerCase())) notFound();
  const q = async (sql: string) => (await pool.query(sql)).rows;
  const [[totals], signups, runs, top] = await Promise.all([
    q(`select
        (select count(*) from users)::int as users,
        (select count(*) from users where created_at > now() - interval '7 days')::int as users7,
        (select count(*) from users where created_at > now() - interval '30 days')::int as users30,
        (select count(*) from workspaces where not archived)::int as workspaces,
        (select count(distinct k.workspace_id) from agent_runs r join tasks k on k.id = r.task_id where r.created_at > now() - interval '7 days')::int as active7,
        (select count(*) from workspaces where plan = 'pro')::int as paying,
        (select count(*) from tasks where kind = 'change' and created_at > now() - interval '30 days')::int as tasks30,
        (select count(*) from tasks where pr_state = 'merged' and updated_at > now() - interval '30 days')::int as merged30,
        (select count(*) from tickets where created_at > now() - interval '30 days')::int as tickets30,
        (select coalesce(sum(input_tokens + output_tokens), 0) from agent_runs where created_at > now() - interval '30 days')::bigint as tokens30`),
    q(`select to_char(d, 'MM-DD') as day, (select count(*) from users u where u.created_at::date = d::date)::int as n
       from generate_series(current_date - 29, current_date, interval '1 day') d order by d`),
    q(`select to_char(d, 'MM-DD') as day, (select count(*) from agent_runs r where r.created_at::date = d::date)::int as n
       from generate_series(current_date - 13, current_date, interval '1 day') d order by d`),
    q(`select w.name, w.slug, w.plan, count(r.id)::int as runs7, (select count(*) from members m where m.workspace_id = w.id)::int as members,
         max(r.created_at) as last
       from workspaces w join tasks k on k.workspace_id = w.id join agent_runs r on r.task_id = k.id
       where r.created_at > now() - interval '7 days' group by w.id order by runs7 desc limit 20`),
  ]);
  const Bars = ({ rows, label }: { rows: { day: string; n: number }[]; label: string }) => {
    const max = Math.max(1, ...rows.map((r) => r.n));
    return (
      <figure className="card p-4">
        <figcaption className="text-[13px] font-medium mb-3">{label}</figcaption>
        <div className="flex items-end gap-1 h-28" role="img" aria-label={`${label}: ${rows.map((r) => `${r.day} ${r.n}`).join(", ")}`}>
          {rows.map((r) => <div key={r.day} title={`${r.day}: ${r.n}`} className="flex-1 bg-accent/70 rounded-t-sm min-h-[2px]" style={{ height: `${(r.n / max) * 100}%` }} />)}
        </div>
        <div className="flex justify-between text-[10px] text-faint mt-1"><span>{rows[0]?.day}</span><span>{rows.at(-1)?.day}</span></div>
      </figure>
    );
  };
  const tiles: [string, string | number][] = [
    ["Users", totals.users], ["New, 7 days", totals.users7], ["New, 30 days", totals.users30], ["Workspaces", totals.workspaces],
    ["Active, 7 days", totals.active7], ["Paying", totals.paying], ["Tasks, 30 days", totals.tasks30], ["Merged, 30 days", totals.merged30],
    ["Tickets, 30 days", totals.tickets30], ["Tokens, 30 days", Number(totals.tokens30).toLocaleString()],
  ];
  return (
    <main className="min-h-dvh bg-bg">
      <div className="max-w-5xl mx-auto p-4 md:p-8 space-y-6">
        <div className="flex items-center gap-3"><Logo /><span className="text-faint text-[13px]">Owner analytics</span></div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {tiles.map(([l, v]) => <div key={l} className="card p-3"><div className="text-[11px] text-faint">{l}</div><div className="text-[20px] font-medium mt-0.5">{v}</div></div>)}
        </div>
        <div className="grid md:grid-cols-2 gap-4">
          <Bars rows={signups} label="Sign-ups, last 30 days" />
          <Bars rows={runs} label="Agent runs, last 14 days" />
        </div>
        <section className="card overflow-x-auto">
          <div className="px-4 pt-4 text-[13px] font-medium">Most active workspaces, last 7 days</div>
          <table className="w-full text-[13px] mt-2">
            <thead><tr className="text-left text-[11px] text-faint"><th className="font-normal px-4 py-2">Workspace</th><th className="font-normal px-2">Plan</th><th className="font-normal px-2">Members</th><th className="font-normal px-2">Runs</th><th className="font-normal px-4 text-right">Last active</th></tr></thead>
            <tbody className="divide-y divide-line">
              {top.map((w: { slug: string; name: string; plan: string; members: number; runs7: number; last: Date }) => (
                <tr key={w.slug}><td className="px-4 py-2">{w.name}</td><td className="px-2 capitalize">{w.plan}</td><td className="px-2">{w.members}</td><td className="px-2">{w.runs7}</td>
                  <td className="px-4 text-right text-faint" suppressHydrationWarning>{new Date(w.last).toLocaleString()}</td></tr>
              ))}
              {!top.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No activity this week.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}

export const dynamic = "force-dynamic";
