# Change management policy

**Owner:** Engineering owner · **Review:** yearly

## Plexus's own code
1. Every change to `main` goes through a pull request. Direct pushes to `main` are blocked by branch protection.
2. CI must pass (type check, lint, build) before merging.
3. Database changes ship as versioned migrations in `web/drizzle/` and are applied automatically on deploy.
4. Vercel keeps every deployment, so a bad release is rolled back by promoting the previous deployment.
5. Emergency fixes may be merged first and reviewed within 1 working day; record them in the review log.

## Changes made through Plexus (customer code)
- Agents work on a copy of the repository in a per-task sandbox and cannot push or merge.
- A person opens the pull request; only approvers can merge; the customer's own branch protection and CI still apply.
- Workspaces can require the review agent to pass on the latest build before Merge unlocks.
- Every approval, merge and revert is in the audit log. Reverts open a revert pull request.

## Review log
| Date | Reviewer | Changes |
| --- | --- | --- |
