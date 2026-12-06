# Architecture: Plexus (clean-room rebuild of the Lightsprint loop)

## Stack

| layer | choice | why |
| --- | --- | --- |
| web | Next.js 15 App Router + TypeScript | one codebase for UI, API routes, webhooks |
| styling | Tailwind v4, own tokens (`app/globals.css`) | fast; original palette, not theirs |
| db | Postgres 16 + Drizzle ORM | relational task/run model, LISTEN/NOTIFY for realtime |
| auth | Auth.js v5: GitHub OAuth (+ dev email login when `DEV_LOGIN=1`) | GitHub token doubles as repo access |
| worker | separate Node process (`worker/`), jobs claimed with `FOR UPDATE SKIP LOCKED` | no extra queue infra |
| sandboxes | one Docker container per task (`plexus-task-<id>`), repo cloned inside | isolation, destroyed on close |
| preview | sandbox runs repo setup + dev command on port 3000, published to a random host port | live URL per task |
| agents | own tool-calling loop over Anthropic Messages API and OpenAI-compatible Chat Completions (OpenAI, OpenRouter) | BYO keys, no markup, any model |
| QA | Playwright (`mcr.microsoft.com/playwright`) screenshots of preview | QA artifacts per task |
| realtime | SSE `/api/tasks/:id/stream` fed by Postgres NOTIFY | multiplayer sessions, no websocket server |
| GitHub | Octokit REST with the user's OAuth token | branch push, PR, merge, revert |
| Slack / Linear / Jira | inbound webhooks + their public REST APIs | tasks from tools teams already use |

## Tables

workspaces, users, members(role), repos, tasks, plans, messages, agent_runs, run_steps, artifacts, skills, memory_entries, model_keys, integrations, audit_events, accounts/sessions (Auth.js). SQL in `db/schema.ts` (Drizzle) → `drizzle/` migrations.

Access rule: every query goes through `lib/authz.ts` (`requireMember(ws, minRole)`), one check per server action/route. Secrets (model keys, env vars) encrypted with AES-256-GCM using `ENCRYPTION_KEY`.

## Routes (by flow)

| route | does | who | flow |
| --- | --- | --- | --- |
| /login, /api/auth/* | sign in | anyone | F01 |
| /onboarding | role → workspace → repo → preview data → env → done | signed-in | F01 |
| /w/[ws] | board | member | F02 |
| POST /api/w/[ws]/tasks | create task (+ starts plan run) | builder+ | F02 |
| /w/[ws]/t/[n] | task: chat, plan, steps, preview, review tabs | member | F02/F03/F05 |
| POST /api/tasks/[id]/messages | user message → steer agent | builder+ | F05 |
| POST /api/tasks/[id]/plan/approve | approve plan → build run | builder+ | F02 |
| POST /api/tasks/[id]/pr | push branch, open PR | builder+ | F02 |
| POST /api/tasks/[id]/merge | merge PR | approver+ | F03 |
| POST /api/tasks/[id]/revert | revert PR | approver+ | F03 |
| GET /api/tasks/[id]/stream | SSE events | member | F05 |
| /w/[ws]/skills, /memory | CRUD markdown | builder+ (edit: approver+) | F06 |
| /w/[ws]/settings/* | repos, env, models, members, integrations | admin | F01 |
| /w/[ws]/audit | audit log | approver+ | — |
| /w/[ws]/health | health score + "start task" | member | F07 |
| POST /api/hooks/slack, /linear, /jira | inbound → task | signed webhook | F04 |

## Agent loop (worker)

Run kinds: `plan` (read-only tools, outputs plan + 2–3 variants), `build` (full tools), `review` (reads diff, writes notes + readiness score), `qa` (screenshots).
Tools: `list_files`, `read_file`, `write_file`, `edit_file`, `run` (shell in sandbox, 120s cap), `finish`. Every call logged as a run_step and NOTIFY'd. New user messages mid-run are injected before the next model turn — that's the shared steering.
System prompt = role + workspace skills + memory entries + repo setup notes.

## Parts that bite

- Untrusted code: containers run with no host mounts, memory/cpu caps, non-root, network on (needs npm), destroyed when task is done.
- Idempotent webhooks: `integrations_events(external_id unique)`.
- Merge gating enforced server-side and still subject to GitHub branch rules.
- Token cost: step cap per run, tracked per run.

## Build order

1. Vertical slice: login → workspace → repo → task → plan run → build run → preview → PR.
2. Musts: roles, board, multiplayer stream, skills/memory, models, merge/revert.
3. Shoulds: review agent, QA screenshots, Slack/Linear/Jira, audit, env/setup.
4. Coulds: health, cost tracking.
