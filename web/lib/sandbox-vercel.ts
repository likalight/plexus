/**
 * Vercel Sandbox driver: one Firecracker microVM per task, repo at /vercel/sandbox,
 * preview served on a public *.vercel.run URL. Sandboxes are persistent: after their
 * session times out, files survive and the next command resumes them.
 *
 * Auth: on Vercel the project's OIDC token is used automatically. Elsewhere (the worker on
 * your laptop) set VERCEL_TOKEN, VERCEL_TEAM_ID and VERCEL_PROJECT_ID.
 */
import { Sandbox } from "@vercel/sandbox";
import { plainUrl, remoteFor, shellUrl } from "./githost";
import type { RepoCfg } from "./sandbox";

const CWD = "/vercel/sandbox";
const SESSION_MS = Number(process.env.SANDBOX_TIMEOUT_MS ?? 45 * 60_000); // Hobby max is 45 min
const cache = new Map<string, Sandbox>();

function creds() {
  const { VERCEL_TOKEN: token, VERCEL_TEAM_ID: teamId, VERCEL_PROJECT_ID: projectId } = process.env;
  return token && teamId && projectId ? { token, teamId, projectId } : {};
}

export const nameFor = (taskId: string) => `plexus-${taskId.slice(0, 12)}`;
const nameOf = (handle: string) => handle.slice("vercel:".length);

async function box(handle: string) {
  const name = nameOf(handle);
  const hit = cache.get(name);
  if (hit) return hit;
  const s = await Sandbox.get({ name, ...creds() });
  cache.set(name, s);
  return s;
}

export async function sh(handle: string, cmd: string, timeoutMs = 120_000) {
  try {
    const s = await box(handle);
    const r = await s.runCommand({ cmd: "bash", args: ["-lc", cmd], cwd: CWD, signal: AbortSignal.timeout(timeoutMs) });
    let out = await r.output("both");
    if (out.length > 200_000) out = out.slice(-200_000);
    return { code: r.exitCode, out };
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? `[timed out after ${timeoutMs / 1000}s]` : (e as Error).message;
    return { code: 124, out: msg };
  }
}

function abs(path: string) {
  const p = path.startsWith("/") ? path : `${CWD}/${path}`;
  const norm = p.split("/").reduce<string[]>((a, seg) => (seg === ".." ? a.slice(0, -1) : seg && seg !== "." ? [...a, seg] : a), []);
  const full = "/" + norm.join("/");
  if (full !== CWD && !full.startsWith(CWD + "/")) throw new Error("path escapes the repo");
  return full;
}

export async function readFile(handle: string, path: string) {
  const buf = await (await box(handle)).readFileToBuffer({ path: abs(path) });
  if (!buf) throw new Error(`${path}: no such file`);
  return buf.toString("utf8");
}

export async function writeFile(handle: string, path: string, content: string | Buffer) {
  const p = abs(path);
  await sh(handle, `mkdir -p "$(dirname '${p.replace(/'/g, "")}')"`, 10_000);
  await (await box(handle)).writeFiles([{ path: p, content: Buffer.isBuffer(content) ? content : Buffer.from(content) }]);
}

const GATE_JS = String.raw`const http=require("http"),net=require("net"),crypto=require("crypto");
const H=process.env.PLEXUS_GATE_HASH,T=+process.env.PLEXUS_GATE_TARGET,P=+process.env.PLEXUS_GATE_PORT;
const ok=r=>r.headers["x-plexus-gate"]===H||(r.headers.cookie||"").split(/;\s*/).includes("plexus_gate="+H);
const page=m=>'<!doctype html><meta name="viewport" content="width=device-width"><title>Preview</title><body style="margin:0;display:grid;place-items:center;min-height:100vh;background:#080a09;color:#eef1e9;font-family:system-ui"><form method="post" action="/__plexus_gate" style="display:flex;flex-direction:column;gap:10px;width:260px"><label for="p">This preview is password protected</label><input id="p" name="password" type="password" autofocus style="padding:10px;border-radius:8px;border:1px solid #333;background:#111;color:#fff"><button style="padding:10px;border-radius:8px;border:0;background:#d5f5a3;font-weight:600">Open preview</button>'+(m?'<p style="color:#f87171;margin:0">'+m+'</p>':'')+'</form></body>';
const s=http.createServer((q,r)=>{
 if(q.url.startsWith("/__plexus_gate")&&q.method==="POST"){let b="";q.on("data",d=>b+=d);q.on("end",()=>{const h=crypto.createHash("sha256").update(new URLSearchParams(b).get("password")||"").digest("hex");
  if(h===H){r.writeHead(303,{"set-cookie":"plexus_gate="+H+"; Path=/; HttpOnly; Secure; SameSite=None",location:"/"});r.end()}else{r.writeHead(401,{"content-type":"text/html"});r.end(page("Wrong password"))}});return}
 if(!ok(q)){r.writeHead(401,{"content-type":"text/html"});return r.end(page(""))}
 const p=http.request({host:"127.0.0.1",port:T,path:q.url,method:q.method,headers:q.headers},x=>{r.writeHead(x.statusCode,x.headers);x.pipe(r)});
 p.on("error",()=>{r.writeHead(502);r.end("Preview is starting")});q.pipe(p)});
s.on("upgrade",(q,k,h)=>{if(!ok(q))return k.destroy();const u=net.connect(T,"127.0.0.1",()=>{u.write(q.method+" "+q.url+" HTTP/1.1\r\n"+Object.entries(q.headers).map(([a,b])=>a+": "+b).join("\r\n")+"\r\n\r\n");u.write(h);k.pipe(u).pipe(k)});u.on("error",()=>k.destroy())});
s.listen(P,"0.0.0.0");`;

async function clone(s: Sandbox, repo: RepoCfg, ghToken: string | null, name: string) {
  // Clone ourselves (token passed by environment, never in the command line) so failures are visible.
  const r = await s.runCommand({
    cmd: "bash", cwd: "/vercel", env: { GH_TOKEN: ghToken ?? "" },
    args: ["-lc", `rm -rf /vercel/sandbox; git clone --quiet --depth 50 --branch ${JSON.stringify(repo.defaultBranch)} "${shellUrl(remoteFor(repo))}" /vercel/sandbox 2>&1 && echo __plexus_cloned__`],
  });
  const out = (await r.output("both")).replaceAll(ghToken ?? "\u0000", "***");
  if (!out.includes("__plexus_cloned__")) {
    await s.delete().catch(() => {});
    cache.delete(name);
    const hint = /Authentication failed|could not read Username|403|Repository not found/i.test(out)
      ? (remoteFor(repo).host === "github" ? " GitHub refused the sign-in token: sign out of Plexus and sign in with GitHub again." : " The access token in Settings → Integrations can't read this repository.") : "";
    throw new Error(`Couldn't clone ${repo.fullName} into the sandbox.${hint}\n${out.slice(-800)}`);
  }
}

/** Bring the default branch up to date in a sandbox that started from an older base snapshot. */
async function refresh(s: Sandbox, repo: RepoCfg, ghToken: string | null) {
  const r = await s.runCommand({
    cmd: "bash", cwd: CWD, env: { GH_TOKEN: ghToken ?? "" },
    args: ["-lc", `git fetch -q --depth 50 "${shellUrl(remoteFor(repo))}" ${JSON.stringify(repo.defaultBranch)} 2>&1 && git reset -q --hard FETCH_HEAD && echo __plexus_fresh__`],
  });
  return (await r.output("both")).includes("__plexus_fresh__");
}

const createOpts = (name: string, repo: RepoCfg) => ({
  name, ports: [repo.previewPort], timeout: SESSION_MS, resources: { vcpus: repo.sandboxSize === "large" ? 4 : 2 },
  env: { ...repo.env, PLEXUS_PREVIEW_DATA: repo.previewData, PORT: String(repo.previewPort), CI: "1" },
  tags: { app: "plexus" }, ...creds(),
});

/**
 * A running sandbox for the task. In order: the task's live sandbox; the task's paused snapshot (its work
 * restored); the repo's base snapshot (setup already done); a fresh clone.
 */
export async function ensure(taskId: string, repo: RepoCfg, branch: string, ghToken: string | null, existing?: string | null, paused?: string | null) {
  const current = existing?.startsWith("vercel:") ? nameOf(existing) : nameFor(taskId);
  try {
    const s = await Sandbox.get({ name: current, ...creds() });
    cache.set(current, s);
    const ok = await sh(`vercel:${current}`, "test -d .git && echo __plexus_ready__", 30_000);
    if (ok.code === 0 && ok.out.includes("__plexus_ready__")) return `vercel:${current}`;
    await s.delete().catch(() => {});
    cache.delete(current);
  } catch { /* not found: create below */ }
  const name = `${nameFor(taskId)}-${Date.now().toString(36)}`;
  const handle = `vercel:${name}`;
  const url = plainUrl(remoteFor(repo));

  for (const [snap, kind] of [[paused, "paused"], [repo.snapshotId, "base"]] as const) {
    if (!snap) continue;
    try {
      const s = await Sandbox.create({ ...createOpts(name, repo), source: { type: "snapshot", snapshotId: snap } });
      cache.set(name, s);
      const ok = await sh(handle, "test -d .git && echo __plexus_ready__", 30_000);
      if (!ok.out.includes("__plexus_ready__")) { await s.delete().catch(() => {}); cache.delete(name); continue; }
      if (kind === "base" && !(await refresh(s, repo, ghToken))) { await s.delete().catch(() => {}); cache.delete(name); continue; }
      return handle;
    } catch { cache.delete(name); /* snapshot expired or gone: try the next way */ }
  }

  const s = await Sandbox.create({ ...createOpts(name, repo), ...(repo.image.startsWith("vercel/") ? { image: repo.image } : {}) });
  cache.set(name, s);
  await clone(s, repo, ghToken, name);
  await sh(handle, `git remote set-url origin ${url} 2>/dev/null; git fetch -q origin ${repo.defaultBranch} 2>/dev/null; git branch -f ${repo.defaultBranch} FETCH_HEAD 2>/dev/null; true`, 60_000);
  return handle;
}

/** Build the repo's base snapshot: a fresh clone with setup already run. Returns the snapshot id. */
export async function buildBase(repoKey: string, repo: RepoCfg, ghToken: string | null) {
  const name = `plexus-base-${repoKey}-${Date.now().toString(36)}`;
  const s = await Sandbox.create({ ...createOpts(name, repo), ...(repo.image.startsWith("vercel/") ? { image: repo.image } : {}) });
  cache.set(name, s);
  try {
    await clone(s, repo, ghToken, name);
    const r = await sh(`vercel:${name}`, `${repo.setupScript} && touch .git/plexus_setup_done`, 900_000);
    if (r.code !== 0) throw new Error(`Setup failed while building the snapshot:\n${r.out.slice(-1500)}`);
    const snap = await s.snapshot({ expiration: 14 * 24 * 3600_000 });
    return { snapshotId: snap.snapshotId, sizeBytes: snap.sizeBytes };
  } finally {
    await s.delete().catch(() => {});
    cache.delete(name);
  }
}

/** Save an idle sandbox as a snapshot and stop it. Returns the snapshot id to resume from. */
export async function pause(handle: string) {
  const s = await box(handle);
  const snap = await s.snapshot({ expiration: 7 * 24 * 3600_000 });
  cache.delete(nameOf(handle));
  return snap.snapshotId;
}

export async function startPreview(handle: string, repo: RepoCfg) {
  const s = await box(handle);
  await s.extendTimeout(SESSION_MS).catch(() => {});
  await sh(handle, "pkill -f plexus-dev || true; pkill -f plexus-svc || true; pkill -f plexus-gate || true", 10_000);
  for (const svc of repo.services ?? []) {
    const n = svc.name.replace(/[^\w-]/g, "");
    await s.runCommand({ cmd: "bash", args: ["-lc", `exec -a plexus-svc-${n} bash -lc ${JSON.stringify(`${svc.command} > /tmp/plexus_svc_${n}.log 2>&1`)}`], cwd: CWD, detached: true });
  }
  // With a password, the dev server listens inside the sandbox and a small gate answers on the public port.
  const gated = !!repo.previewPasswordHash;
  const appPort = gated ? repo.previewPort + 1 : repo.previewPort;
  await s.runCommand({
    cmd: "bash", args: ["-lc", `exec -a plexus-dev bash -lc ${JSON.stringify(`${repo.devCommand} > /tmp/plexus_dev.log 2>&1`)}`],
    cwd: CWD, env: { PORT: String(appPort) }, detached: true,
  });
  if (gated) {
    await s.writeFiles([{ path: "/tmp/plexus/gate.js", content: Buffer.from(GATE_JS) }]);
    await s.runCommand({ cmd: "bash", args: ["-lc", "exec -a plexus-gate node /tmp/plexus/gate.js > /tmp/plexus_gate.log 2>&1"], cwd: CWD, detached: true,
      env: { PLEXUS_GATE_HASH: repo.previewPasswordHash!, PLEXUS_GATE_TARGET: String(appPort), PLEXUS_GATE_PORT: String(repo.previewPort) } });
  }
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    const r = await sh(handle, `curl -s -o /dev/null -w '%{http_code}' http://localhost:${appPort}/ ; echo; pgrep -f plexus-dev >/dev/null && echo __plexus_alive__`, 15_000);
    const [code] = r.out.trim().split("\n");
    if (code && code !== "000") return s.domain(repo.previewPort);
    if (!r.out.includes("__plexus_alive__")) throw new Error(`Preview server exited:\n${(await devLog(handle)).slice(-1500)}`);
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error(`Preview didn't answer on port ${appPort} within 120s:\n${(await devLog(handle)).slice(-1500)}`);
}

export async function spawnBackground(handle: string, script: string) {
  const s = await box(handle);
  await s.extendTimeout(SESSION_MS).catch(() => {});
  await s.runCommand({ cmd: "bash", args: ["-lc", script], cwd: CWD, detached: true });
}

export async function devLog(handle: string) {
  return (await sh(handle, "tail -c 4000 /tmp/plexus_dev.log 2>/dev/null", 10_000)).out;
}

export async function destroy(handle: string) {
  const name = nameOf(handle);
  try { await (await box(handle)).delete(); } catch { /* already gone */ }
  cache.delete(name);
}
