# Data handling and encryption policy

**Owner:** Security owner · **Review:** yearly

## What Plexus stores
| Data | Where | Protection |
| --- | --- | --- |
| Account profile (name, email, GitHub ID) | Neon | Provider encryption at rest, TLS |
| GitHub OAuth token | Neon | Provider encryption at rest; used only to act for that user |
| Model keys, repo environment variables, integration tokens | Neon | **AES-256-GCM** (`web/lib/crypto.ts`) plus provider encryption |
| Tasks, plans, messages, agent steps, reviews | Neon | Provider encryption at rest, TLS |
| QA screenshots and recordings | Vercel Blob (private) | Served only after a task access check |
| Repository code | Per-task sandbox only | Deleted when the task is closed or merged |

## Rules
1. Do not copy customer code or data out of the sandbox or database except to provide the service.
2. Do not put customer data in logs, error messages or analytics.
3. Encryption key (`ENCRYPTION_KEY`) lives only in the hosting provider's encrypted settings and the worker's `.env.worker`. Rotate it if exposed.
4. **Deletion:** deleting a workspace in the database removes its tasks, plans, messages, artifact records and keys (foreign-key cascades). Gap: there is no self-service workspace deletion yet, and Blob files are not removed automatically; delete them under `plexus/<taskId>/` when handling a deletion request.
5. **Retention:** sandboxes are deleted at merge or close. Other workspace data is kept until the workspace is deleted.

## Review log
| Date | Reviewer | Changes |
| --- | --- | --- |
