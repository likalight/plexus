import { asc, eq } from "drizzle-orm";
import { db, t } from "@/db";
import { requireMember, atLeast } from "@/lib/authz";
import { PageHeader } from "@/components/ui";
import { saveSkill, deleteSkill } from "../actions";
import { BUILTIN_SKILLS, SKILL_LIBRARY } from "@/lib/builtin-skills";

const STARTERS = [
  { name: "design.md", body: "# Design system\n- Colours and spacing come from the existing tokens; never hard-code hex values.\n- Buttons: primary for the one main action per screen.\n- Empty states say what to do next." },
  { name: "review.md", body: "# Code standards\n- Match the surrounding code style.\n- No new dependencies without saying why.\n- Every user-facing change gets a test or a screenshot." },
];

export default async function Skills({ params }: { params: Promise<{ ws: string }> }) {
  const { ws: slug } = await params;
  const { ws, role } = await requireMember(slug);
  const skills = await db.select().from(t.skills).where(eq(t.skills.workspaceId, ws.id)).orderBy(asc(t.skills.name));
  const edit = atLeast(role, "approver");
  const list = skills.length ? skills : [];

  return (
    <div>
      <PageHeader title="Skills" sub="Shared instructions every agent reads before it works" />
      <div className="max-w-3xl mx-auto p-4 md:p-6 space-y-4">
        {!edit && <p className="text-[13px] text-muted">Approvers and admins curate skills. You can read them here.</p>}
        {list.map((s) => (
          <form key={s.id} action={saveSkill.bind(null, slug)} className="card p-4 space-y-2">
            <input type="hidden" name="id" value={s.id} />
            <div className="flex items-center gap-2">
              <input name="name" defaultValue={s.name} disabled={!edit} className="input h-8 font-mono max-w-xs" />
              <span className="flex-1" />
              {edit && <button formAction={deleteSkill.bind(null, slug, s.id)} className="btn-ghost h-7 text-danger">Delete</button>}
              {edit && <button className="btn-secondary h-7">Save</button>}
            </div>
            <textarea name="body" defaultValue={s.bodyMd} disabled={!edit} rows={8} className="textarea font-mono text-[12px]" />
          </form>
        ))}
        <section className="space-y-2 pt-2">
          <div className="label">Built in · always on</div>
          <p className="text-[12px] text-muted">Every agent gets the ones that fit its job. Add a team skill with the same name to replace one.</p>
          <div className="card divide-y divide-line">
            {BUILTIN_SKILLS.map((b) => {
              const overridden = skills.some((x) => x.name === b.name);
              return (
                <details key={b.name} className="px-4 py-3">
                  <summary className="cursor-pointer list-none flex items-center gap-3">
                    <code className="font-mono text-[12.5px] text-accent">{b.name}</code>
                    <span className="flex-1 text-[13px] text-muted">{b.summary}</span>
                    <span className="text-[11px] text-faint">{overridden ? "replaced by yours" : b.kinds.join(", ")}</span>
                  </summary>
                  <pre className="mt-2 whitespace-pre-wrap text-[12px] text-text/90 font-mono">{b.body}</pre>
                  {edit && !overridden && (
                    <form action={async () => { "use server"; const fd = new FormData(); fd.set("name", b.name); fd.set("body", b.body); await saveSkill(slug, fd); }} className="mt-2">
                      <button className="btn-ghost h-7 text-[12px] border border-line">Customise for this workspace</button>
                    </form>
                  )}
                </details>
              );
            })}
          </div>
        </section>
        {edit && (
          <section className="space-y-2 pt-2">
            <div className="label">Library · add and edit</div>
            <div className="grid sm:grid-cols-2 gap-2">
              {SKILL_LIBRARY.filter((l) => !skills.some((x) => x.name === l.name)).map((l) => (
                <form key={l.name} action={async () => { "use server"; const fd = new FormData(); fd.set("name", l.name); fd.set("body", l.body); await saveSkill(slug, fd); }} className="card p-3 flex flex-col gap-2">
                  <code className="font-mono text-[12.5px]">{l.name}</code>
                  <span className="text-[12px] text-muted flex-1">{l.summary}</span>
                  <button className="btn-secondary h-7 self-start text-[12px]">Add</button>
                </form>
              ))}
            </div>
          </section>
        )}
        {edit && (
          <form action={saveSkill.bind(null, slug)} className="card p-4 space-y-2 border-dashed">
            <div className="label">New skill</div>
            <input name="name" placeholder="testing.md" className="input h-8 font-mono max-w-xs" />
            <textarea name="body" rows={5} placeholder="Write conventions the agents must follow." className="textarea font-mono text-[12px]" />
            <div className="flex items-center gap-2">
              <button className="btn-primary h-8">Add skill</button>
              {!skills.length && STARTERS.map((st) => (
                <button key={st.name} formAction={async () => { "use server"; const fd = new FormData(); fd.set("name", st.name); fd.set("body", st.body); await saveSkill(slug, fd); }}
                  className="btn-ghost h-8">Use {st.name} starter</button>
              ))}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
