# Information security policy

**Owner:** Security owner · **Applies to:** everyone with access to Plexus's code, infrastructure or customer data · **Review:** yearly

## Purpose
Protect the confidentiality, integrity and availability of customer code and data, and of the systems that run Plexus.

## Rules
1. Follow the policies in this folder. Exceptions need written approval from the security owner, with an end date.
2. Customer code and data are used only to provide the service the customer asked for.
3. Least privilege: get the lowest access that does the job, and give it back when the job is done.
4. Secrets (API keys, tokens, passwords) never go in source code, tickets, chat or logs. Store them in the hosting provider's encrypted settings or encrypted in the database.
5. Turn on multi-factor authentication on every account that can reach production: GitHub, Vercel, Neon, model providers, email.
6. Report suspected security problems to the security owner straight away (see [incident response](incident-response.md)).

## Roles
- **Security owner:** owns these policies, runs reviews, leads incidents.
- **Engineering owner:** owns change management, backups and infrastructure.
- One person may hold both while the team is small.

## Review log
| Date | Reviewer | Changes |
| --- | --- | --- |
