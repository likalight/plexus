/** Plexus worker: claims queued agent runs, one at a time per slot, and executes them. */
import { claim, pauseIdle, requeueStale, runOne } from "@/lib/runner";
import { tickSchedules } from "@/lib/automations";
import { claimCase, requeueStaleCases, runCase } from "./evals";
import { claimTriage, runTriage } from "@/lib/support";

const SLOTS = Number(process.env.WORKER_SLOTS ?? 3);
let stopping = false;

async function slot(i: number) {
  while (!stopping) {
    const tk = await claimTriage().catch(() => null);
    if (tk) { console.log(`[slot ${i}] triage SUP-${tk.number}`); await runTriage(tk); continue; }
    const run = await claim().catch((e) => { console.error(e); return null; });
    if (!run) {
      // Nothing for people's tasks: work on an eval replay, if one is waiting.
      const c = await claimCase().catch(() => null);
      if (c) { console.log(`[slot ${i}] eval case ${c.id}`); await runCase(c); continue; }
      await new Promise((r) => setTimeout(r, 1500)); continue;
    }
    const seg = Number(process.env.RUN_SEGMENT_MS ?? 0);
    await runOne(run, `slot ${i}`, seg ? Date.now() + seg : Infinity);
  }
}

// Scheduled automations, and runs whose runner died.
setInterval(() => { tickSchedules().catch((e) => console.error("automations", e)); }, 30_000);
tickSchedules().catch(() => {});
setInterval(() => { requeueStale().catch(() => {}); requeueStaleCases().catch(() => {}); pauseIdle().catch(() => {}); }, 30_000);

if ((process.env.HOSTED === "1") && process.env.SANDBOX_DRIVER !== "vercel") {
  console.error("HOSTED=1 needs SANDBOX_DRIVER=vercel: on a shared deployment, agent code must never run on this machine.");
  process.exit(1);
}
if (process.env.SANDBOX_DRIVER === "vercel" && !process.env.VERCEL_OIDC_TOKEN && !(process.env.VERCEL_TOKEN && process.env.VERCEL_TEAM_ID && process.env.VERCEL_PROJECT_ID)) {
  console.error("Vercel Sandbox needs VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID (see .env.worker.example).");
  process.exit(1);
}
console.log(`Plexus worker up with ${SLOTS} slots, sandboxes: ${process.env.SANDBOX_DRIVER ?? "docker"}`);
process.on("SIGINT", () => { stopping = true; setTimeout(() => process.exit(0), 500); });
process.on("SIGTERM", () => { stopping = true; setTimeout(() => process.exit(0), 500); });
await Promise.all(Array.from({ length: SLOTS }, (_, i) => slot(i)));
