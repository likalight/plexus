# Security overview

Plexus lets a product team describe a change, have AI agents plan and build it in an isolated sandbox,
and merge it only after a human approves. This page explains how Plexus protects your code and data.

## Architecture

| Part | Where it runs | Notes |
| --- | --- | --- |
| Web app and API | Vercel (serverless) | HTTPS only. No agent code runs here. |
| Database | Neon Postgres | Encrypted at rest by the provider. TLS in transit. |
| Agent sandboxes | Vercel Sandbox (one microVM per task) | Created per task, deleted when the task is closed or merged. |
| Screenshots and recordings | Vercel Blob, **private** store | Served only through Plexus after a task access check. |
| Agent worker | Operator-controlled machine | Claims jobs from the database and drives sandboxes. Refuses to run agent code locally in hosted mode. |
| AI models | Anthropic, OpenAI or OpenRouter | Your own API key. Prompts contain the code the agent reads. |

## Your code

- Agents work on a **copy** of the repository inside a per-task sandbox. They have no access to your Git remote.
- Agents never push or merge. A person opens the pull request; only **approvers** can merge, and GitHub branch protection, required reviews and CI still apply.
- Workspaces can require a passing **review agent** before Merge unlocks, with the blocking severities chosen by an admin.
- Sandboxes are destroyed on merge or close. Reverts open a revert pull request; they never rewrite history.

## Access

- Sign-in with GitHub OAuth. Plexus never sees your GitHub password.
- Three roles per workspace: **Builder** (propose, preview), **Approver** (also review, merge, revert), **Admin** (also settings, keys, members, integrations). Every API route checks the caller's role server-side.
- Every task, plan approval, merge, revert, rule change and automation change is written to an **audit log** with who did it and when.

## Secrets

- Model API keys, repository environment variables and integration tokens are encrypted with **AES-256-GCM** before they are stored. The key lives only in the hosting provider's encrypted environment settings.
- Secrets are masked in the UI and never sent to the browser in plain text. Agents are told never to print secrets.
- Inbound webhooks are verified: Slack and Linear by HMAC signature, Jira by a secret token in the URL. Repeated deliveries are ignored.

## AI and your data

- Prompts go to the model provider you choose, under **your** account and its data terms.
- Plexus does not train models and does not sell or share your data.

## Reporting a problem

See [SECURITY.md](../../SECURITY.md).
