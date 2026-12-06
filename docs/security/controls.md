# Control matrix: SOC 2 Security (common criteria)

Status: ✅ in place · 🟡 partly in place · ❌ gap. Evidence paths are in this repository unless noted.

| Criterion | Control | Evidence | Status |
| --- | --- | --- | --- |
| **CC1 Control environment** | | | |
| CC1.1–1.5 | Written security policies with named owners and yearly review | `docs/security/policies/*`, review logs, git history | 🟡 Written; first review not yet logged |
| CC1.4 | People acknowledge the acceptable-use policy when they join | Signed acknowledgement per person | ❌ No team or process yet |
| **CC2 Communication** | | | |
| CC2.2 | Security responsibilities communicated to staff | Policies, onboarding checklist | 🟡 |
| CC2.3 | Security commitments communicated to customers; a way to report issues | `docs/security/overview.md`, `SECURITY.md` | ✅ |
| **CC3 Risk assessment** | | | |
| CC3.1–3.4 | Yearly risk assessment, including fraud and change risks | `docs/security/risk-register.md` (to create) | ❌ |
| **CC4 Monitoring** | | | |
| CC4.1 | Control health checked regularly | Quarterly access review and vendor review entries | ❌ Not yet run |
| **CC5 Control activities** | | | |
| CC5.2 | Technology controls: role checks on every API route | `web/lib/authz.ts` (`requireMember`, `requireTaskAccess`) | ✅ |
| CC5.3 | Policies put into practice | This matrix, tracked quarterly | 🟡 |
| **CC6 Logical access** | | | |
| CC6.1 | Role-based access: builder / approver / admin | `web/lib/authz.ts`, Settings → Team | ✅ |
| CC6.1 | Secrets encrypted at rest (AES-256-GCM) | `web/lib/crypto.ts` | ✅ |
| CC6.1 | Agent screenshots and recordings in a private store, served after an access check | `web/app/api/artifacts/[...path]/route.ts` | ✅ |
| CC6.2–6.3 | Access granted by invite, changed by admins, logged | `invite`, `setRole` in `web/app/w/[ws]/actions.ts`; audit log | ✅ |
| CC6.2 | Access removed promptly when someone leaves | Offboarding checklist | ❌ No member removal in the UI yet |
| CC6.3 | Quarterly access review of workspaces, Vercel, Neon and GitHub | Dated review entries | ❌ |
| CC6.1 | MFA on admin accounts (GitHub, Vercel, Neon, model providers) | Screenshots of MFA settings | 🟡 To confirm and record |
| CC6.6 | Inbound webhooks verified (HMAC, secret token) and deduplicated | `web/app/api/hooks/[kind]/[token]/route.ts` | ✅ |
| CC6.6 | HTTPS only; no agent code on the web tier | Vercel; `HOSTED` guard in `web/lib/sandbox.ts` | ✅ |
| CC6.8 | Untrusted code runs only in per-task sandboxes, destroyed after use | `web/lib/sandbox-vercel.ts`, `destroy()` on merge/close | ✅ |
| **CC7 System operations** | | | |
| CC7.1 | Dependency vulnerability alerts and update PRs | `.github/dependabot.yml`; GitHub Dependabot alerts on | 🟡 Config added; turn alerts on in GitHub |
| CC7.2 | Activity logged: audit log of tasks, approvals, merges, rule and automation changes | `audit_events` table, Audit log page | ✅ |
| CC7.2 | Platform logs and error monitoring | Vercel logs; alerting | 🟡 Logs only, no alerting |
| CC7.3–7.5 | Incident response plan, tested yearly | `policies/incident-response.md` | 🟡 Written; not tested |
| **CC8 Change management** | | | |
| CC8.1 | Changes go through pull requests; agents cannot push or merge; approvers merge | `web/app/api/tasks/[id]/actions/route.ts` (`open_pr`, `merge`) | ✅ |
| CC8.1 | Optional rule: Merge locked until the review agent passes on the latest build | `web/lib/rules.ts`, Settings → Merge rules | ✅ |
| CC8.1 | Branch protection on `main` of the Plexus repo itself | GitHub branch rules screenshot | ❌ To turn on |
| CC8.1 | CI runs type check and lint on every pull request and push to `main` | `.github/workflows/ci.yml`, Actions history | ✅ |
| CC8.1 | Schema changes via versioned migrations, applied on deploy | `web/drizzle/*`, `vercel-build` script | ✅ |
| **CC9 Risk mitigation** | | | |
| CC9.2 | Vendors reviewed yearly; their SOC 2 reports collected | `policies/vendor-management.md`, vendor register | 🟡 Register written; reports not yet collected |
| CC6.5 | Customer data deleted on request | Manual process in `policies/data-handling.md` | 🟡 No self-service deletion; Blob files removed by hand |
| CC9.1 | Backups and restore tested | `policies/business-continuity.md` | 🟡 Provider backups; restore not tested |

## Next steps, cheapest first

1. Turn on MFA everywhere and record it (free).
2. Turn on branch protection for `main` and Dependabot alerts on GitHub (free).
3. Write the risk register (`risk-register.md`) and run the first quarterly access review (free, about an hour).
4. Test a database restore from Neon into a scratch branch and log it (free).
5. Add member removal to Settings → Team and an offboarding checklist (small code change).
6. Only then: a readiness check with a boutique, AICPA peer-reviewed CPA firm, then a Type 1 report.
