# Incident response policy

**Owner:** Security owner · **Review:** yearly, tested yearly with a tabletop exercise

## What counts as an incident
Any suspected unauthorised access, data exposure, leaked secret, malicious code in a sandbox escaping it, or an outage that stops customers working.

## Steps
1. **Report:** anyone who notices something tells the security owner straight away.
2. **Triage (within 4 hours):** decide severity.
   - **High:** customer data or secrets exposed, or unauthorised access. Work on it now.
   - **Medium:** a weakness that could expose data but has not.
   - **Low:** everything else.
3. **Contain:** revoke or rotate the affected secrets (GitHub OAuth secret, `AUTH_SECRET`, model keys, webhook secrets, Vercel tokens), stop the worker, pause automations, remove access.
4. **Fix and recover:** patch, redeploy, and restore data if needed (see [business continuity](business-continuity.md)).
5. **Tell people:** tell affected customers within 72 hours of confirming a High incident that exposed their data, and follow any legal duties that apply (for example Singapore's PDPA).
6. **Learn:** write a short post-incident note within 5 working days: what happened, impact, cause, fixes.

## Incident log
| Date | Severity | Summary | Customers told | Post-incident note |
| --- | --- | --- | --- | --- |

## Test log
| Date | Scenario | Participants | Follow-ups |
| --- | --- | --- | --- |
