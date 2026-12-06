# Vendor management policy

**Owner:** Security owner · **Review:** yearly

Before using a vendor that touches customer code or data, check its security (SOC 2 report or equivalent), its data terms, and whether it trains on customer data. Re-check every year.

## Vendor register
| Vendor | Used for | Customer data it sees | Assurance to collect | Last checked |
| --- | --- | --- | --- | --- |
| Vercel | Hosting, Blob storage, Sandbox | Code in sandboxes, screenshots, app traffic | SOC 2 Type 2 report (Vercel trust centre) | |
| Neon | Postgres database | All stored workspace data | SOC 2 Type 2 report (Neon trust centre) | |
| GitHub | Sign-in, repositories, pull requests | Customer repositories via the user's token | SOC 2 report (GitHub trust centre) | |
| Anthropic | AI model (customer's own key) | Code and prompts sent by agents | Security documentation, data usage terms | |
| OpenAI | AI model (customer's own key) | Code and prompts sent by agents | Security documentation, data usage terms | |
| OpenRouter | AI model routing (customer's own key) | Code and prompts sent by agents | Data terms; check the routed provider too | |
| Slack, Linear, Jira | Optional integrations | Messages and issue text that start tasks | Each vendor's trust centre | |

For the audit, list these as **carved-out subservice organisations** and keep their latest reports.

## Review log
| Date | Reviewer | Changes |
| --- | --- | --- |
