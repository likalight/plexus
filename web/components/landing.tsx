import Link from "next/link";
import { Logo } from "@/components/logo";
import { SessionDemo } from "@/components/session-demo";
import { ContourField } from "@/components/contour-field";
import { BoardPanel, ReviewPanel, PlanPanel, SteerPanel, MergePanel, SetupPanel, QuestionsPanel, ProofPanel, GatePanel, AutomationsPanel } from "@/components/landing-panels";

const STEPS = [
  {
    title: "Plan against the real code",
    body: "Describe the change the way you'd say it out loud. An agent reads the repository, asks the questions that matter, and proposes a plan, often with two or three options. Comment until it's right, then approve.",
    panel: <PlanPanel />,
  },
  {
    title: "Build together, in a sandbox",
    body: "The change is built in its own isolated machine with a live preview. Everyone on the task sees each step, and a message sent mid-build is read before the agent's next move.",
    panel: <SteerPanel />,
  },
  {
    title: "An engineer decides what ships",
    body: "A reviewer agent grades every finding by severity and QA records the preview. A person opens the pull request, an approver merges it, and your branch rules and CI still apply.",
    panel: <MergePanel />,
  },
];

const FEATURES = [
  {
    tag: "Plans",
    title: "Questions go to the person who owns the answer.",
    body: "The planner tags each question Q1, Q2 and routes it to product, design or engineering. Answer with a click, or reply “Q2: B” in the chat. Every answer lands in a Decisions log next to the plan, with who decided and when.",
    panel: <QuestionsPanel />,
  },
  {
    tag: "Proof",
    title: "See that it works before you read the diff.",
    body: "After every build, QA takes desktop and mobile screenshots and records a walkthrough of the preview. The builder charts each code path it changed and names the test or evidence that proves it.",
    panel: <ProofPanel />,
  },
  {
    tag: "Merge rules",
    title: "Merge unlocks when the review passes.",
    body: "Choose which roles the rule applies to and which severities block. Ask for a fresh review after every build, or grade changes against your own review checklist. Lower findings still show; they just don't block.",
    panel: <GatePanel />,
  },
  {
    tag: "Automations",
    title: "Recurring work, started for you.",
    body: "Run agents on a schedule or when something happens: a pull request merges, a run fails, an issue lands in Linear or Jira. Each run is an ordinary task the team can see, and only an approver can merge it.",
    panel: <AutomationsPanel />,
  },
];

const SOURCES = ["Slack", "Linear", "Jira", "GitHub", "Plexus"];

const CONTEXT = [
  { title: "Shared skills", body: "Design rules and code standards as markdown every agent reads first." },
  { title: "Team memory", body: "Decisions and conventions, so nobody explains the stack twice." },
  { title: "Any model", body: "Claude, GPT or anything on OpenRouter, with your own key and no markup." },
];

const ROLES = [
  { role: "Builder", who: "PMs, designers, ops", can: "Start tasks, comment on plans, steer agents, try previews, open pull requests" },
  { role: "Approver", who: "Engineers, leads", can: "Everything a builder can, plus merge and revert" },
  { role: "Admin", who: "Whoever set it up", can: "Everything, plus repositories, model keys, members and integrations" },
];

const FAQ = [
  { q: "What does it cost?", a: "Nothing to sign up. Agents call AI models with a key you add (Anthropic, OpenAI or OpenRouter), so you pay the provider directly with no markup. An offline demo model runs the whole flow without a key." },
  { q: "What do I need?", a: "A GitHub account and a repository. A setup agent works out how to install and run it, and a second agent checks that setup from a clean copy before anyone builds on it." },
  { q: "Where does the code run?", a: "Each task gets its own isolated virtual machine. Your repository is copied in, the agent works there, and the machine is deleted when the task is closed or merged." },
  { q: "Can an agent push to main?", a: "No. Agents never touch your remote. A person opens the pull request, only approvers can merge, and GitHub's branch protection, reviews and CI apply as usual." },
  { q: "Can agents run without anyone asking?", a: "Only through automations you set up, on a schedule or on an event. They plan, or plan and build, like any task. Merging still needs an approver, and merge rules still apply." },
  { q: "Is this a company?", a: "No. Plexus is a student project about how product teams and coding agents could work together. Treat it as a demo, not a service with guarantees." },
];

const wrap = "mx-auto max-w-[1200px] px-5 sm:px-8";

export function Landing() {
  return (
    <div className="landing bg-black text-[#eef1e9] min-h-dvh">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-black/70 backdrop-blur-xl">
        <div className={`${wrap} h-14 flex items-center gap-7`}>
          <Logo />
          <nav className="ml-6 hidden md:flex items-center gap-6 text-[13.5px] text-muted">
            <a href="#how" className="hover:text-text">How it works</a>
            <a href="#features" className="hover:text-text">Features</a>
            <a href="#setup" className="hover:text-text">Setup</a>
            <a href="#roles" className="hover:text-text">Roles</a>
            <a href="#faq" className="hover:text-text">Questions</a>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link href="/login" className="btn-ghost h-8 text-[13.5px]">Sign in</Link>
            <Link href="/login" className="btn-primary h-8 px-3.5 text-[13.5px]">Get started</Link>
          </div>
        </div>
      </header>

      <section className={`${wrap} pt-16 sm:pt-24`}>
        <h1 className="display max-w-[15ch] text-[44px] leading-[1.02] sm:text-[64px] lg:text-[76px]">Your whole team, steering one agent.</h1>
        <div className="mt-7 flex flex-col lg:flex-row lg:items-end gap-8 lg:gap-16">
          <p className="max-w-[36rem] text-[17px] sm:text-[18px] leading-[1.55] text-muted">
            Describe a change in plain English. Plexus plans it against your real codebase, builds it in its own sandbox
            with a live preview, and waits for an engineer to approve the merge.
          </p>
          <div className="flex flex-wrap gap-3 lg:ml-auto">
            <Link href="/login" className="btn-primary h-11 px-5 text-[15px]">Sign in with GitHub</Link>
            <a href="#how" className="btn-secondary h-11 px-5 text-[15px]">See how it works</a>
          </div>
        </div>
      </section>

      <section className={`${wrap} mt-14 sm:mt-16`}>
        <div className="relative overflow-hidden rounded-[22px] border border-white/10">
          <ContourField className="absolute inset-0 h-full w-full" />
          <div className="relative grid lg:grid-cols-[1fr_minmax(0,460px)_1fr] items-center gap-6 px-4 sm:px-8 py-10 sm:py-16">
            <div className="hidden lg:flex justify-end -mr-10 translate-y-10 z-0"><BoardPanel /></div>
            <div className="relative z-10"><SessionDemo /></div>
            <div className="hidden lg:flex -ml-10 -translate-y-8 z-20"><ReviewPanel /></div>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-[13.5px] text-faint">
          <span>Start a task from</span>
          {SOURCES.map((s) => <span key={s} className="text-muted">{s}</span>)}
        </div>
      </section>

      <section id="how" className="mt-24 sm:mt-32 border-t border-white/[0.07]">
        <div className={`${wrap} py-20 sm:py-28`}>
          <h2 className="display text-[34px] sm:text-[46px] leading-[1.05] max-w-[18ch]">From a sentence to a merged pull request.</h2>
          <div className="mt-16 space-y-20 sm:space-y-28">
            {STEPS.map((s, i) => (
              <div key={s.title} className={`grid lg:grid-cols-2 gap-10 lg:gap-20 items-center ${i % 2 ? "lg:[&>*:first-child]:order-2" : ""}`}>
                <div>
                  <div className="flex items-center gap-3 text-[14px] text-accent">
                    <span className="grid place-items-center h-7 w-7 rounded-full border border-accent/40">{i + 1}</span>
                    Step {i + 1} of {STEPS.length}
                  </div>
                  <h3 className="display mt-5 text-[28px] sm:text-[34px] leading-[1.1]">{s.title}</h3>
                  <p className="mt-4 max-w-[46ch] text-[16px] leading-[1.65] text-muted">{s.body}</p>
                </div>
                <div className="relative rounded-[20px] border border-white/10 bg-[radial-gradient(120%_120%_at_30%_0%,rgba(213,245,163,0.12),transparent_55%)] p-5 sm:p-8">
                  {s.panel}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="features" className="border-t border-white/[0.07]">
        <div className={`${wrap} py-20 sm:py-28`}>
          <h2 className="display text-[34px] sm:text-[46px] leading-[1.05] max-w-[20ch]">Built for the whole team, not just the agent.</h2>
          <div className="mt-14 grid md:grid-cols-2 gap-5">
            {FEATURES.map((f) => (
              <article key={f.tag} className="rounded-[20px] border border-white/10 p-5 sm:p-7 flex flex-col">
                <div className="text-[13px] text-accent">{f.tag}</div>
                <h3 className="display mt-3 text-[22px] sm:text-[26px] leading-[1.15]">{f.title}</h3>
                <p className="mt-3 text-[15px] leading-[1.65] text-muted">{f.body}</p>
                <div className="mt-6 flex-1 rounded-[16px] bg-[radial-gradient(120%_120%_at_30%_0%,rgba(213,245,163,0.10),transparent_55%)] p-3 sm:p-5">{f.panel}</div>
              </article>
            ))}
          </div>
          <p className="mt-8 text-[14px] text-faint">Also: a Console view that keeps every task on the left and the live session on the right, an inbox that only shows what needs you, and an audit log of who proposed, approved and merged what.</p>
        </div>
      </section>

      <section id="setup" className="border-t border-white/[0.07]">
        <div className={`${wrap} py-20 sm:py-28 grid lg:grid-cols-2 gap-10 lg:gap-20 items-center`}>
          <div>
            <h2 className="display text-[34px] sm:text-[46px] leading-[1.05] max-w-[16ch]">Set up once, checked twice.</h2>
            <p className="mt-5 max-w-[46ch] text-[16px] leading-[1.65] text-muted">
              Connect a repository and a setup agent works out what the app is, how to install it and how to run its tests,
              then writes it down as a brief. A separate verifier replays everything from a clean copy and only marks the
              environment ready when every check passes.
            </p>
          </div>
          <SetupPanel />
        </div>
        <div className={`${wrap} pb-20 sm:pb-28`}>
         <div className="grid sm:grid-cols-3 gap-px bg-white/[0.07] rounded-[16px] overflow-hidden border border-white/[0.07]">
          {CONTEXT.map((c) => (
            <div key={c.title} className="bg-black p-6 sm:p-7">
              <h3 className="text-[16px] font-medium">{c.title}</h3>
              <p className="mt-2 text-[14.5px] leading-[1.6] text-muted">{c.body}</p>
            </div>
          ))}
        </div>
        </div>
      </section>

      <section id="roles" className="border-t border-white/[0.07]">
        <div className={`${wrap} py-20 sm:py-28`}>
          <h2 className="display text-[34px] sm:text-[46px] leading-[1.05] max-w-[20ch]">Anyone can build. Engineers decide what ships.</h2>
          <div className="mt-12 border-t border-white/10">
            {ROLES.map((r) => (
              <div key={r.role} className="grid sm:grid-cols-[180px_220px_1fr] gap-x-6 gap-y-1 py-6 border-b border-white/10">
                <div className="display text-[22px]">{r.role}</div>
                <div className="text-[14px] text-faint sm:pt-1">{r.who}</div>
                <div className="text-[15px] text-muted sm:pt-0.5">{r.can}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section id="faq" className="border-t border-white/[0.07]">
        <div className={`${wrap} py-20 sm:py-28 grid lg:grid-cols-[1fr_1.4fr] gap-12`}>
          <h2 className="display text-[34px] sm:text-[46px] leading-[1.05]">Questions</h2>
          <div>
            {FAQ.map((f) => (
              <details key={f.q} className="group border-b border-white/10 py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-[17px] font-medium">
                  {f.q}
                  <span className="text-accent text-[22px] leading-none transition-transform group-open:rotate-45" aria-hidden>+</span>
                </summary>
                <p className="mt-3 max-w-[60ch] text-[15px] leading-[1.65] text-muted">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className={`${wrap} pb-20`}>
        <div className="relative overflow-hidden rounded-[22px] border border-white/10">
          <ContourField className="absolute inset-0 h-full w-full opacity-80" />
          <div className="relative px-6 sm:px-12 py-16 sm:py-20 flex flex-wrap items-end justify-between gap-8">
            <h2 className="display text-[36px] sm:text-[52px] leading-[1.02] max-w-[14ch]">Try it on one of your repos.</h2>
            <Link href="/login" className="btn-primary h-12 px-6 text-[15px]">Sign in with GitHub</Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-white/[0.07]">
        <div className={`${wrap} py-10 flex flex-wrap items-center gap-4 text-[13px] text-faint`}>
          <Logo small />
          <span>A student project. Bring your own model key.</span>
        </div>
      </footer>
    </div>
  );
}
