# Access control policy

**Owner:** Security owner · **Review:** yearly, access reviewed quarterly

## In the product
- Workspace roles: **Builder** (propose, preview), **Approver** (also review, merge, revert), **Admin** (also settings, keys, members, integrations).
- Role checks run on the server for every API route and server action (`web/lib/authz.ts`).
- New members join by admin invite only. Role changes are written to the audit log.
- Merging may also need a passing review agent, set under Settings → Merge rules.

## For people who run Plexus
| System | Who | How |
| --- | --- | --- |
| GitHub (Plexus repo) | Engineers | Personal accounts, MFA required |
| Vercel (hosting, Blob, Sandbox) | Engineering owner | Personal account, MFA required |
| Neon (database) | Engineering owner | Through Vercel; MFA required |
| Model provider consoles | Engineering owner | MFA required |
| Agent worker machine | Engineering owner | Disk encryption and screen lock on; secrets in `.env.worker` only |

## Joining, changing, leaving
1. **Joining:** grant the least access needed; record who approved it.
2. **Changing roles:** remove access that is no longer needed the same day.
3. **Leaving:** remove all access within 1 working day, rotate any shared secret the person could see (`AUTH_SECRET`, `ENCRYPTION_KEY` needs a re-encryption plan, tokens, webhook secrets), and record it.

## Quarterly access review
List every account in the table above and every workspace admin. Remove what is not needed. Log it below.

## Review log
| Date | Reviewer | Accounts reviewed | Removed |
| --- | --- | --- | --- |
