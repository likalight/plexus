#!/usr/bin/env bash
# Dev helper: run the worker until no runs are queued or running, then stop it (whole process group).
cd "$(dirname "$0")/.." && set -a && . ./.env.local && set +a
LOG=${1:-/tmp/plexus-worker.log}
setsid npx tsx worker/index.ts > "$LOG" 2>&1 & W=$!
for i in $(seq 1 ${2:-60}); do sleep 3
  n=$(psql "$DATABASE_URL" -tAc "select count(*) from agent_runs where status in ('queued','running')")
  [ "$n" = "0" ] && break; done
kill -- -$W 2>/dev/null; sleep 1; tail -6 "$LOG"
