<div align="center">

<img src="docs/images/banner.png" alt="Plexus: your whole team, steering one agent" width="100%" />

<br />

**A multiplayer AI workspace where a whole team plans, builds, previews, reviews and merges real code together.**

**Lightsprint REA for SIT Hackrift.** A clean-room rebuild of the product loop popularised by [Lightsprint](https://lightsprint.ai), made for learning.

<br />

[![CI](https://github.com/likalight/plexus/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/likalight/plexus/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-d5f5a3?labelColor=101310&color=d5f5a3&style=flat-square)](LICENSE)
[![Status: pilot](https://img.shields.io/badge/status-pilot-d5f5a3?labelColor=101310&color=d5f5a3&style=flat-square)](#-for-hackrift-teams)
[![SIT HackRift](https://img.shields.io/badge/SIT-HackRift-d5f5a3?labelColor=101310&color=d5f5a3&style=flat-square)](#-for-hackrift-teams)

![Next.js 15](https://img.shields.io/badge/Next.js-15-eef1e9?logo=nextdotjs&logoColor=eef1e9&labelColor=101310&style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-eef1e9?logo=typescript&logoColor=eef1e9&labelColor=101310&style=flat-square)
![Postgres 16](https://img.shields.io/badge/Postgres-16-eef1e9?logo=postgresql&logoColor=eef1e9&labelColor=101310&style=flat-square)
![Vercel Sandbox](https://img.shields.io/badge/Vercel-Sandbox-eef1e9?logo=vercel&logoColor=eef1e9&labelColor=101310&style=flat-square)
![Claude Code](https://img.shields.io/badge/Claude_Code-supported-eef1e9?logo=claude&logoColor=eef1e9&labelColor=101310&style=flat-square)
![Codex](https://img.shields.io/badge/Codex-supported-eef1e9?logo=openai&logoColor=eef1e9&labelColor=101310&style=flat-square)

<br />

[**For HackRift teams**](#-for-hackrift-teams) · [**Features**](#-features) · [**Quick start**](#-quick-start) · [**Deploy**](#deploy-on-vercel-website--your-computer-agent-worker) · [**Architecture**](#architecture)

<br />

<img src="docs/images/live-session.png" alt="A task in Plexus: the shared session on the left, where two teammates and the agents talk, and the plan on the right" width="100%" />

<sub>Two teammates on one task. Mei asks for a change while the agents are mid-run; the builder picks it up before its next step.</sub>

</div>

<br />

## ✦ Why Plexus

Most AI coding tools are single-player: one person, one chat, one laptop. Hackathon teams aren't.
In Plexus, **everyone on the team works on the same tasks with the same agents, at the same time.**

- A teammate describes a change in plain English. A planner agent reads the repo and proposes options.
- The questions go to the right person (product, design or engineering). Anyone can answer.
- A builder agent writes the code in its own sandbox, with a live preview URL the whole team can open.
- A reviewer grades the diff and a QA agent records screenshots and a walkthrough video.
- Teammates message the agents mid-run to steer them. An approver merges the PR.

Each teammate's tasks run on **their own Claude or ChatGPT plan**, linked with one command from their laptop,
or on the team's key or event credits.

## ⚡ For HackRift teams

HackRift teams are 3–5 SIT students who start a project from scratch. There's no cap on team size in Plexus.

<table>
<tr>
<td width="50%" valign="top">

**1. One person starts the team**

Sign in with GitHub and pick **Start a new repo**. Plexus creates it on your account with a README,
and its setup agent gets ready to build. An existing empty repo works too.

</td>
<td width="50%"><img src="docs/images/setup.png" alt="The setup task after a new workspace is created" /></td>
</tr>
<tr>
<td valign="top">

**2. Share one join link**

**Settings → Team → Create join link**, then paste it in the team chat. Teammates sign in with GitHub and land in the
same workspace as Approvers, and they're invited to the repo so their builds can push.

</td>
<td><img src="docs/images/join.png" alt="The join page a teammate sees" /></td>
</tr>
<tr>
<td valign="top">

**3. Everyone connects their laptop**

**Settings → You → Get my connect command.** One command finds Claude Code or Codex and links that person's own plan.
From then on, the tasks they start run on it.

</td>
<td><img src="docs/images/connect-laptop.png" alt="The connect-your-laptop commands for macOS, Linux and Windows" /></td>
</tr>
<tr>
<td valign="top">

**4. Build together**

Describe the first change (usually "scaffold the app"). Answer the planner's questions, approve a plan, watch it build,
open the preview, and merge. Once the first change lands, setup runs again so later tasks get live previews.

</td>
<td><img src="docs/images/plan.png" alt="A plan with two options and the planner's answered questions" /></td>
</tr>
</table>

**Organisers:** set `EVENT_NAME="SIT HackRift"` and an `EVENT_*_API_KEY` so teams without their own plan can still build.
Each team gets a token cap (`EVENT_WORKSPACE_TOKEN_CAP`, default 3M), and the daily run limit is off during the event.
See [Event mode](#event-mode-for-organisers).

## ✦ Features

| | |
| --- | --- |
| **Shared sessions** | Everyone on a task sees the agents' steps live and who else is watching. Messages sent mid-run steer the agent before its next step. |
| **Join links** | One link puts the whole team in one workspace and gives them repo access. No limit on team size. |
| **Your own plan** | One command per laptop links Claude Code (Claude plan) or Codex (ChatGPT plan). Each person's tasks run on their own subscription. |
| **Plan mode** | A planner reads the repo and proposes 2–3 options. Comment to revise, approve to build. |
| **Questions by role** | The planner's questions are routed to Product, Design or Engineering. A Decisions view records every answer. |
| **Cloud agents** | Builder works in a per-task sandbox (Vercel Sandbox microVM, Docker, or a local folder). |
| **Live preview** | Each task gets its own preview URL, checked to actually answer before it's shown. |
| **Review hub** | The reviewer grades findings critical / high / medium / low; diff viewer; download patch. |
| **Proof** | After each build: desktop and mobile screenshots, a walkthrough video, and flow charts of the logic that changed. |
| **Merge rules** | Lock Merge for chosen roles until the review passes. GitHub branch rules, reviews and CI still apply. One-click revert. |
| **Automations** | Agents on a schedule or on events (PR merged, Slack mention, new Linear/Jira issue). |
| **Any model** | Anthropic, OpenAI, any OpenRouter model, Claude Code or Codex. An offline demo model runs the full flow with no key. |
| **Inbox, Plans, Health, Audit** | What needs you; every plan; delivery health; who proposed, approved and merged what. |

## ✦ Screenshots

<table>
<tr>
<td width="50%"><img src="docs/images/questions.png" alt="The planner's questions, tagged by discipline" /><br /><sub><b>Questions by role.</b> The planner asks before it plans.</sub></td>
<td width="50%"><img src="docs/images/review.png" alt="The review hub with merge readiness, findings and diff" /><br /><sub><b>Review hub.</b> Merge readiness, graded findings, the diff.</sub></td>
</tr>
<tr>
<td><img src="docs/images/proof.png" alt="Proof tab with a walkthrough video and a flow chart" /><br /><sub><b>Proof.</b> A walkthrough of the preview and the logic that changed.</sub></td>
<td><img src="docs/images/board.png" alt="The team's task board" /><br /><sub><b>Board.</b> Every task the team has in flight.</sub></td>
</tr>
<tr>
<td><img src="docs/images/join-link.png" alt="Team settings with the join link" /><br /><sub><b>Team.</b> One join link; roles per person.</sub></td>
<td><img src="docs/images/landing.png" alt="The Plexus landing page" /><br /><sub><b>Landing page.</b></sub></td>
</tr>
</table>

<div align="center"><img src="docs/images/mobile.png" alt="A task on a phone" width="260" /><br /><sub>Works on a phone too.</sub></div>

<sub>Screenshots use the offline demo model and the bundled demo repo, so the agents' output is placeholder text.</sub>

## 🚀 Quick start

Run everything locally with no keys, using the offline demo model:

```bash
git clone https://github.com/likalight/plexus && cd plexus
docker compose up -d db
cd web && cp .env.example .env.local   # use the "Running everything locally" block; set DEV_LOGIN=1
npm install && npm run db:migrate
npm run dev                            # http://localhost:3000
npm run worker                         # in a second terminal
```

Sign in, connect `local:/absolute/path/to/plexus/demo-repo`, and pick **Offline demo model**.
The whole loop runs: setup → verify → plan → approve → build → preview → review → QA.

## Architecture

```
Next.js 15 (App Router) ── Postgres 16 (Drizzle) ◀── browsers poll task state (works on serverless)
        │                         ▲
        │ queue runs              │ claim with advisory lock, heartbeat
        ▼                         │
     worker (Node) ── agent loop (Anthropic / OpenAI-compatible tool calling)
        │
        ├─ sandbox driver: vercel (microVM per task)  |  docker (container)  |  local (folder, no isolation)
        ├─ preview: setup once, dev server on $PORT, wait for port
        └─ GitHub via the user's OAuth token: push branch, PR, merge, revert
```

Run kinds: `setup → verify` (environment), `plan → build → review + qa` (changes).
Details: [`docs/architecture.md`](docs/architecture.md).

## Deploy on Vercel (website) + your computer (agent worker)

```
Browser ──▶ Vercel (Next.js app) ──▶ Neon Postgres ◀── worker on your computer ──▶ Vercel Sandbox VMs
                                        ▲                                          (agent code + previews)
                              Vercel Blob (QA screenshots)
```

The website runs on Vercel. Agent runs can take longer than a Vercel Function is allowed to run, so the
worker runs on your computer. It never executes agent code locally: with `HOSTED=1` it only drives
Vercel Sandbox microVMs, and it refuses to start otherwise.

**1. GitHub repo.** Push this repository to GitHub.

**2. Vercel project.** vercel.com → Add New → Project → import the repo → set **Root Directory** to `web` → Deploy
(the first deploy fails until step 4; that's expected).

**3. Storage.** In the project's **Storage** tab: create a **Neon** Postgres database and a **Blob** store and
connect both to the project. That adds `DATABASE_URL` and `BLOB_READ_WRITE_TOKEN`.

**4. GitHub sign-in.** github.com → Settings → Developer settings → OAuth Apps → New:
homepage `https://<your-app>.vercel.app`, callback `https://<your-app>.vercel.app/api/auth/callback/github`.

**5. Environment variables** (Project → Settings → Environment Variables), see [`web/.env.example`](web/.env.example):
`AUTH_SECRET`, `ENCRYPTION_KEY` (both `openssl rand -hex 32`), `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`,
`APP_URL` and `AUTH_URL` (your https URL), `AUTH_TRUST_HOST=true`, `HOSTED=1`, `SANDBOX_DRIVER=vercel`, `DB_POOL_MAX=3`.
Then **Redeploy**. The build runs database migrations (`vercel-build`).

**6. Worker on your computer** (Node 22+, Git, Chrome for screenshots):

```bash
cd web
npm install
cp .env.worker.example .env.worker   # fill in: same DATABASE_URL, ENCRYPTION_KEY, BLOB token; a Vercel token, team ID, project ID
npm run worker:hosted
```

Leave it running while you use the app. Tasks queue while it's off and start when it's back.

**Costs on Vercel Hobby (free):** about 5 active CPU-hours of Sandbox a month, 45-minute sandbox sessions and
10 at a time. Past the free allowance Vercel pauses new sandboxes rather than charging. Sandboxes keep their files
when their session ends; press **Restart** on the Preview tab to bring a preview back. Model costs go to whoever's
key a workspace uses (bring your own key, or the offline demo model).

**Who can use it:** anyone with a GitHub account can sign in and create their own workspace. There's no task cap.

## Event mode (for organisers)

Set these on the Vercel project (see [`web/.env.example`](web/.env.example)):

| name | what |
| --- | --- |
| `EVENT_NAME` | e.g. `SIT HackRift`. Turns on event wording and lifts the daily run limit. |
| `EVENT_ANTHROPIC_API_KEY`, `EVENT_OPENAI_API_KEY`, `EVENT_OPENROUTER_API_KEY` | Used by teams without their own key or linked plan. |
| `EVENT_WORKSPACE_TOKEN_CAP` | Total tokens per team on the event keys (default 3,000,000; `0` for no cap). |

- Raise `WORKER_SLOTS` on the laptop worker for a few dozen teams. It only drives Vercel Sandbox VMs.
- The browser polls task state every 2s while an agent works and every 6s otherwise. Each poll is a Vercel
  Function call, so pick a Vercel plan with headroom.

## Run it all locally

Requirements: Node 22, Postgres 16 (or Docker), Git, and either Docker (recommended) or `SANDBOX_DRIVER=local`.

```bash
docker compose up -d db
cd web
cp .env.example .env.local     # use the "Running everything locally" block; set DEV_LOGIN=1
npm install && npm run db:migrate
npm run build && npm start     # http://localhost:3000
npm run worker                 # second terminal
```

**Try it with no keys:** repository `local:/absolute/path/to/demo-repo` (local only) and the "Offline demo model".
The whole loop runs: setup → verify → plan → approve → build → preview → review → QA.

### Environment variables

| name | what |
| --- | --- |
| `DATABASE_URL` | Postgres connection string |
| `AUTH_SECRET` | `openssl rand -hex 32` |
| `ENCRYPTION_KEY` | 64 hex chars; encrypts model keys, env vars and integration secrets. Same value for app and worker. |
| `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET` | GitHub OAuth app |
| `HOSTED` | `1` on a shared deployment: GitHub repos only, Vercel Sandbox only, no dev login |
| `SANDBOX_DRIVER` | `vercel` (microVMs, public previews), `docker` (container per task) or `local` (no isolation) |
| `VERCEL_TOKEN`, `VERCEL_TEAM_ID`, `VERCEL_PROJECT_ID` | Sandbox access for a worker running outside Vercel |
| `BLOB_READ_WRITE_TOKEN` | stores QA screenshots in Vercel Blob (otherwise `ARTIFACT_DIR` on disk) |
| `DEV_LOGIN` | `1` enables email-only login. Ignored on Vercel or when `HOSTED=1`. |
| `APP_URL` | public URL, used in Slack replies and webhook URLs |
| `CHROME_PATH` | Chrome binary for QA screenshots (auto-detected on macOS, Windows, Linux) |
| `WORKER_SLOTS` | concurrent agent runs per worker (default 3) |
| `DB_POOL_MAX` | Postgres connections per process (default 5; use 3 on Vercel) |

### GitHub sign-in and PRs

Signing in with GitHub grants `repo` scope so agents can push task branches and open PRs as you; merges respect
your branch protection, required reviews and CI.

### Integrations

Settings → Integrations shows each webhook URL once connected.
- **Slack:** app with `app_mentions:read` and `chat:write`; Event Subscriptions → the webhook URL; paste the signing secret and bot token.
- **Linear:** workspace webhook on Issues → the URL; paste its signing secret; optionally only issues with a label.
- **Jira:** system webhook for "issue created" → the URL (the URL carries the secret).

## Tests

- `scripts/drain.sh` runs the worker until the queue is empty (used to test pipelines).
- `scripts/seed-demo.ts` seeds a demo workspace with the local demo repo and the offline model.
- `scripts/test-hooks.ts` checks webhook signatures, task creation and de-duplication against a running app.

## Safety notes

- `local` sandboxes run agent commands directly on your machine. Use Vercel Sandbox or Docker for anything real.
- With `HOSTED=1`, the worker refuses to start unless sandboxes are Vercel Sandbox, and local-folder repos are rejected.
- Agents never touch git remotes; the platform pushes only when someone clicks **Open PR**.
- Secrets are encrypted at rest and never sent back to the browser.

## Licence

MIT, for the code in this repository.
