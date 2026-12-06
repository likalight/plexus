# Business continuity and backups policy

**Owner:** Engineering owner · **Review:** yearly, restore tested yearly

## Backups
- **Database:** Neon point-in-time restore, within the window of the current plan. Check the window yearly and record it.
- **Code:** GitHub is the source of truth; every deployment is kept by Vercel.
- **Secrets:** stored in Vercel's encrypted settings; a sealed offline copy of `ENCRYPTION_KEY` is kept by the security owner, because data encrypted with it cannot be recovered without it.

## Recovery targets
| What | Target |
| --- | --- |
| Web app outage | Roll back to the last good deployment within 1 hour |
| Database loss or corruption | Restore to a point before the event within 4 hours |
| Worker machine loss | Start a worker on another machine from `.env.worker.example` within 1 day; queued runs resume |

## Yearly restore test
Restore the database into a scratch Neon branch, start the app against it, sign in, open a task. Record the result below.

## Test log
| Date | Tester | What was restored | Time taken | Result |
| --- | --- | --- | --- | --- |
