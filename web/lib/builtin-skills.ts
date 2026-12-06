/**
 * Skills that ship with Plexus. Each run kind gets the ones that fit it. A workspace skill with the
 * same name replaces the built-in one, so teams can tune any of them.
 */
export type BuiltinSkill = { name: string; summary: string; kinds: string[]; body: string };

export const BUILTIN_SKILLS: BuiltinSkill[] = [
  {
    name: "plan-well",
    summary: "How the planner grounds a plan in the code and writes it for non-engineers.",
    kinds: ["plan"],
    body: `- Find the code that handles this today before proposing anything. Name the files.
- Say what the user will see change, in one or two sentences, before any technical detail.
- Offer options only when there is a real trade-off (scope, design, risk). Say which you recommend and why.
- List risks you can see: data migrations, permissions, anything shared by other pages.
- End with how we will know it works: the test to add and what to check in the preview.`,
  },
  {
    name: "tests-first",
    summary: "For bug fixes: reproduce the bug as a failing test before changing code.",
    kinds: ["build"],
    body: `- If the task is a bug, first write a test that fails the way the report describes. Run it and see it fail.
- Then make the smallest change that turns it green. Run the full test command afterwards.
- If the repo has no test setup, write a short script that demonstrates the bug and its fix instead, and say so.
- Never delete or weaken an existing test to make the build pass.`,
  },
  {
    name: "prove-it",
    summary: "What evidence a build should leave behind for reviewers.",
    kinds: ["build"],
    body: `- For every code path you changed, be able to point at the test or command output that exercises it.
- If something is visible, make sure the preview shows it on the main page a user would open.
- If you could not verify something, say exactly what and why. Unverified is fine; unstated is not.`,
  },
  {
    name: "review-checklist",
    summary: "The default reviewer's checklist and how it grades severity.",
    kinds: ["review"],
    body: `Check, in order: does it do what was asked (and nothing extra); does it break anything nearby; are errors and empty states handled; are there tests for the new behaviour; does it follow the repo's existing patterns.
Grade each finding: critical = data loss, security hole or broken main flow; high = a bug users will hit or a missed requirement; medium = edge case or maintainability risk; low = style or naming.
Be specific: file, what is wrong, what to do instead. No praise, no restating the diff.`,
  },
  {
    name: "security-review",
    summary: "Security checks the reviewer applies to every diff.",
    kinds: ["review"],
    body: `- Secrets: nothing new hard-coded, logged or sent to the client.
- Access: every new route or action checks who is calling and what they may touch.
- Input: user input is validated; SQL, shell and HTML are built safely.
- Dependencies: new packages are well known and pinned; flag anything with install scripts.
Report anything found as at least high.`,
  },
  {
    name: "accessibility-review",
    summary: "Accessibility checks for any change people can see.",
    kinds: ["review"],
    body: `- Buttons and links are real buttons and links; icon-only controls have a label.
- Inputs have labels; errors are announced in text, not only colour.
- Text contrast is at least 4.5:1; focus is visible; everything works by keyboard.
Report problems in the main flow as high, elsewhere as medium.`,
  },
  {
    name: "answer-from-code",
    summary: "How Ask answers questions about the product.",
    kinds: ["ask"],
    body: `- Answer the question first, in plain language, in a few sentences. Details after.
- Ground every claim in a file you read. If behaviour depends on configuration or data you cannot see, say so.
- If the code and the docs disagree, trust the code and point out the mismatch.
- Never guess at numbers, limits or dates. Find them or say you could not.`,
  },
  {
    name: "visual-proof",
    summary: "Screenshots or recordings for every change people can see.",
    kinds: ["build", "qa"],
    body: `- If the diff touches anything visible (a page, component, style, copy, asset), the proof is a capture of it in the running preview.
- Pick the exact route and state that shows the change: the page, the filter, the open dialog. A capture of the home page proves nothing about a settings dialog.
- Prefer a still. Record only what a still can't hold: a multi-step flow, an animation, a loading or error state, a toast.
- Before capturing, make sure the page has actually rendered (wait for a selector you know appears), never a blank or half-loaded screen.
- Name each capture in Title Case after what it shows, and replace captures that no longer match the code.`,
  },
  {
    name: "logic-proof",
    summary: "Flow charts and evidence for changes with nothing to look at.",
    kinds: ["build"],
    body: `- For logic, data flow, an API, a job, a permission check or error handling: draw each changed path as one Mermaid flowchart of how it runs now.
- Keep removed steps in the chart, marked removed; mark new steps added and edited ones changed. Name the file behind each step.
- Under each chart, name the test or command output that exercises the new path. A path with no proof is listed as unproven, never left out.`,
  },
  {
    name: "expected-output-proof",
    summary: "Evidence for output the preview can't show: emails, messages, PDFs, CLIs.",
    kinds: ["build"],
    body: `- When the change is an email, a chat message, a PR comment, an export, a CLI or a screen the preview doesn't run, write down what it should look like and do, line by line.
- Check each expectation against the code and say whether it holds. Render what you can on its own (the HTML of an email, the text of a message, a sample export).
- Attach the expectations, the verdict for each, and the renders.`,
  },
  {
    name: "interactive-qa",
    summary: "An exploratory pass through the running app that reports bugs instead of fixing them.",
    kinds: ["qa"],
    body: `- Agree the scope first: which flows, which roles, which devices. If nobody said, take the main flow the change touches.
- Drive the preview like a careful new user: happy path, then empty states, errors, long text, slow network, back button, refresh mid-flow.
- Never edit application code to reach a state. If you can't get somewhere, say so.
- Report every problem with the steps to reproduce, what you expected, what happened, and a capture. Grade each one with the findings format.
- Note what you checked and found fine, and what you couldn't check.`,
  },
  {
    name: "qa-profile",
    summary: "Keep a QA profile in the repo: how to test this codebase, not a list of tests.",
    kinds: ["build", "qa"],
    body: `- If the repo has plexus/qa/qa-profile.yml, read it before testing and follow it: the test harness, how to seed data, the roles to log in as, and known quirks.
- When you learn something about testing this repo that the next person would need (a flaky selector, a required env var, a seed command), add it to the profile in the same change.
- The profile records how to run QA here. Test cases live in the tests themselves, never in the profile.
- If there is no profile and the task is about testing, propose one: harness, setup, roles, product areas, quirks.`,
  },
  {
    name: "qa-review",
    summary: "Prove a branch works from its diff, and write up the result.",
    kinds: ["review"],
    body: `- Read the diff and decide which proofs it needs: visual for visible changes, logic for behaviour, expected-output for things the preview can't show. Always at least one.
- Run each proof, then merge what they found into one write-up with a section per kind and one overall verdict: works, works with issues, or doesn't work.
- Put anything you couldn't determine in its own list. Don't guess.`,
  },
  {
    name: "findings-format",
    summary: "One shape for every finding a review produces.",
    kinds: ["review", "qa"],
    body: `Every finding has: a severity (critical, high, medium or low), a one-line title that states the problem, the file or screen, what you saw, and what to do instead.
- critical: data loss, a security hole, or the main flow broken for everyone.
- high: a bug people will hit, or a requirement that wasn't met.
- medium: an edge case, a confusing state, or a maintainability risk.
- low: naming, style, polish.
List worst first. When merging findings from several checks, keep the higher severity of duplicates and drop exact repeats.`,
  },
  {
    name: "plain-instructions",
    summary: "Write so another agent or a busy person can't misread it.",
    kinds: ["review", "qa", "plan"],
    body: `- One instruction per sentence. Subject, verb, object. Active voice.
- Use the same word for the same thing every time. No synonyms for variety.
- Say exactly what to do: "Change the button label to Save changes", not "consider improving the label".
- No hedging, no filler. If something is uncertain, say once what is uncertain and why.`,
  },
  {
    name: "design-to-code",
    summary: "Build from a Figma link or an attached design, in the repo's own components.",
    kinds: ["plan", "build"],
    body: `- If the request has a figma.com link and Figma tools are available, read the linked frame first: layout, spacing, type, colours, and the components it uses. If not, use attached images in .plexus/images/.
- Treat the design as a reference to adapt, not code to paste. Reuse the repo's existing components and design tokens (check a design-md skill if there is one) before writing new ones.
- Match what matters to the person: hierarchy, spacing rhythm, states (hover, empty, error, loading) and responsive behaviour. Say where you deviated and why.
- Capture the result at the same size as the design so reviewers can compare side by side.`,
  },
  {
    name: "environment-setup",
    summary: "How the setup agent gets an unfamiliar repo running.",
    kinds: ["setup", "verify"],
    body: `- Read the README, package manifests, lockfiles, Dockerfiles and CI config before running anything.
- Use the package manager the lockfile implies. Prefer the repo's own scripts over invented commands.
- Services the app needs but the sandbox lacks (databases, queues) are not failures of setup: note them as unknowns and whether the preview can work without them.
- The dev server must listen on $PORT and 0.0.0.0.`,
  },
];

/** Templates teams can add as their own skills, then edit. */
export const SKILL_LIBRARY: { name: string; summary: string; body: string }[] = [
  { name: "design-md", summary: "Your design rules: colours, type, spacing, components to reuse.", body: "# Design rules\n\n- Colours: [list your tokens]\n- Type: [fonts and sizes]\n- Spacing: [scale]\n- Reuse these components before writing new ones: [list]\n- Never: [things to avoid]" },
  { name: "conventions", summary: "How code is written here: structure, naming, patterns to follow.", body: "# Conventions\n\n- Folder structure: [describe]\n- Naming: [rules]\n- Data access goes through: [module]\n- Error handling: [pattern]\n- Tests live in: [path], run with: [command]" },
  { name: "release-notes", summary: "How to write user-facing changelog entries.", body: "# Release notes\n\n- One line per change, starting with a verb: Added, Fixed, Changed.\n- Say what the user can now do, not how it was built.\n- Link the task key at the end." },
  { name: "migration-safety", summary: "Rules for database and schema changes.", body: "# Migrations\n\n- Additive first: add columns as nullable, backfill, then enforce.\n- Never rename or drop in the same release as the code change.\n- Every migration must run on a copy of production-sized data in under [N] seconds." },
  { name: "review-skill-builder", summary: "Turn your team's review checklist into review skills: risk, conventions, front end.", body: "# Build our review skills\n\nAsk Plexus (Ask mode) to run /review-skill-builder.\n\n1. Scan the repo: sensitive paths, data contracts, test and CI setup, design system, past review comments, reverted PRs.\n2. Recommend which of these fit, with evidence: risk-review (blast radius, rollback cost), conventions-review (local idioms), frontend-review (component reuse, design tokens).\n3. Ask me which to build and for any rules of our own.\n4. Write each one as a skill named <name>-review-agent, using findings-format for severities, and check it against a few past PRs.\n5. Propose them as new workspace skills." },
  { name: "copy-voice", summary: "Your product's voice for UI text.", body: "# Voice\n\n- Plain words, short sentences, sentence case.\n- Buttons say what happens: \"Save changes\", not \"OK\".\n- Error messages say what went wrong and what to do next." },
];

/**
 * The skills a run should follow: built-ins for its kind, plus any the team asked for by name ("/qa-review"),
 * overridden by workspace skills of the same name.
 */
export function skillsFor(kind: string, workspace: { name: string; bodyMd: string }[], requested: string[] = []) {
  const own = new Map(workspace.map((s) => [s.name, s]));
  const builtins = BUILTIN_SKILLS.filter((b) => (b.kinds.includes(kind) || requested.includes(b.name)) && !own.has(b.name)).map((b) => ({ name: b.name, bodyMd: b.body }));
  return [...builtins, ...workspace];
}
