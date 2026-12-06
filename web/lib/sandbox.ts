/**
 * Per-task sandboxes. Three drivers, picked by SANDBOX_DRIVER:
 *  - "vercel": Vercel Sandbox microVMs with public preview URLs (see sandbox-vercel.ts). Required when HOSTED=1.
 *  - "docker" (default): one container per task, repo at /work, preview port published on 127.0.0.1.
 *  - "local": one folder per task under SANDBOX_ROOT, plain processes. No isolation — for laptops
 *    without Docker and for development only.
 * Repos are "owner/name" on GitHub, or "local:/abs/path" (copied in; handy for demos and tests).
 * The sandbox handle is "vercel:<name>", "docker:<container>" or "local:<dir>".
 */
import * as V from "./sandbox-vercel";
import { authUrl, plainUrl, remoteFor } from "./githost";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync, cpSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createServer, connect } from "node:net";

const pexec = promisify(execFile);
const DRIVER = (process.env.SANDBOX_DRIVER ?? "docker") as "docker" | "local" | "vercel";
/** Public deployments must never run agent code on the host or read host folders. */
export const HOSTED = process.env.HOSTED === "1" || !!process.env.VERCEL;
const ROOT = process.env.SANDBOX_ROOT ?? resolve(process.cwd(), "../.sandboxes");
const short = (taskId: string) => taskId.slice(0, 12);

export type RepoCfg = {
  /** github (default), gitlab or bitbucket. */
  provider?: string;
  fullName: string; defaultBranch: string; image: string; setupScript: string;
  devCommand: string; previewPort: number; env: Record<string, string>; previewData: string;
  /** Prebuilt base snapshot (Vercel) to start new sandboxes from. */
  snapshotId?: string | null;
  services?: { name: string; command: string }[];
  /** standard (2 vCPU) or large (4 vCPU) on Vercel Sandbox. */
  sandboxSize?: string;
  previewPasswordHash?: string | null;
};

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
const remote = (repo: RepoCfg) => remoteFor(repo);
const isLocal = (h: string) => h.startsWith("local:");
const isVercel = (h: string) => h.startsWith("vercel:");
const dirOf = (h: string) => h.slice(6);
const ctrOf = (h: string) => h.slice(7);

function spawnCollect(cmd: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; input?: string }) {
  return new Promise<{ code: number; out: string }>((res) => {
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env });
    let out = "";
    const add = (d: Buffer) => { out += d.toString(); if (out.length > 200_000) out = out.slice(-200_000); };
    p.stdout.on("data", add); p.stderr.on("data", add);
    const timer = setTimeout(() => { p.kill("SIGKILL"); out += `\n[timed out after ${o.timeoutMs / 1000}s]`; }, o.timeoutMs);
    p.on("error", (e) => { out += String(e); });
    p.on("close", (code) => { clearTimeout(timer); res({ code: code ?? 137, out }); });
    if (o.input !== undefined) p.stdin.end(o.input); else p.stdin.end();
  });
}

async function docker(args: string[], timeout = 60_000) {
  const r = await pexec("docker", args, { timeout, maxBuffer: 20 * 1024 * 1024 });
  return r.stdout;
}

function localEnv(dir: string): NodeJS.ProcessEnv {
  let extra: Record<string, string> = {};
  try { extra = JSON.parse(readFileSync(join(dir, "..", `${dir.split("/").pop()}.env.json`), "utf8")); } catch {}
  return { ...process.env, ...extra, HOME: process.env.HOME, CI: "1" };
}

/** Snapshots and pausing are Vercel Sandbox features; other drivers start from scratch and never pause. */
export const supportsSnapshots = () => DRIVER === "vercel";
export async function buildBaseSnapshot(repoKey: string, repo: RepoCfg, ghToken: string | null) {
  if (DRIVER !== "vercel") return null;
  return V.buildBase(repoKey, repo, ghToken);
}
export async function pause(handle: string | null | undefined) {
  if (!handle || !isVercel(handle)) return null;
  return V.pause(handle);
}

/** Where run logs and tools live inside a sandbox: outside the repo's working tree. */
export function workDir(handle: string) {
  return isLocal(handle) ? `${dirOf(handle)}/.git/plexus` : "/tmp/plexus";
}

/** Start a shell script in the background inside the sandbox and return straight away. */
export async function spawnBackground(handle: string, script: string) {
  if (isVercel(handle)) return V.spawnBackground(handle, script);
  if (isLocal(handle)) {
    const dir = dirOf(handle);
    const p = spawn("bash", ["-lc", script], { cwd: dir, env: localEnv(dir), detached: true, stdio: "ignore" });
    p.unref();
    return;
  }
  await sh(handle, `nohup bash -c ${q(script)} >/dev/null 2>&1 &`, 10_000);
}

/** Run a shell command in the sandbox's repo root. Never throws on non-zero exit. */
export async function sh(handle: string, cmd: string, timeoutMs = 120_000) {
  if (isVercel(handle)) return V.sh(handle, cmd, timeoutMs);
  if (isLocal(handle)) return spawnCollect("bash", ["-lc", cmd], { cwd: dirOf(handle), env: localEnv(dirOf(handle)), timeoutMs });
  return spawnCollect("docker", ["exec", "-w", "/work", ctrOf(handle), "bash", "-lc", cmd], { timeoutMs });
}

function safePath(handle: string, path: string) {
  const root = dirOf(handle);
  const p = resolve(root, path);
  if (p !== root && !p.startsWith(root + "/")) throw new Error("path escapes the repo");
  return p;
}

export async function readFile(handle: string, path: string) {
  if (isVercel(handle)) return V.readFile(handle, path);
  if (isLocal(handle)) return readFileSync(safePath(handle, path), "utf8");
  const r = await sh(handle, `cat -- ${q(path)}`, 20_000);
  if (r.code !== 0) throw new Error(r.out.trim() || `cannot read ${path}`);
  return r.out;
}

export async function writeFile(handle: string, path: string, content: string | Buffer) {
  if (isVercel(handle)) return V.writeFile(handle, path, content);
  if (isLocal(handle)) {
    const p = safePath(handle, path);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content);
    return;
  }
  // Binary content goes through base64 so it survives the pipe.
  const bin = Buffer.isBuffer(content);
  const r = await spawnCollect("docker", ["exec", "-i", "-w", "/work", ctrOf(handle), "bash", "-c", `mkdir -p "$(dirname -- ${q(path)})" && ${bin ? "base64 -d" : "cat"} > ${q(path)}`], { timeoutMs: 20_000, input: bin ? content.toString("base64") : content });
  if (r.code !== 0) throw new Error(r.out || "write failed");
}

async function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => (typeof a === "object" && a ? res(a.port) : rej(new Error("no port")))); });
  });
}

/** Create (or reuse) the task's sandbox with the repo checked out on its own branch. */
export async function ensureSandbox(taskId: string, repo: RepoCfg, branch: string, ghToken: string | null, existing?: string | null, paused?: string | null): Promise<string> {
  const env = { ...repo.env, PLEXUS_PREVIEW_DATA: repo.previewData };
  let handle: string;
  if (HOSTED && (DRIVER !== "vercel" || repo.fullName.startsWith("local:"))) {
    throw new Error("This deployment only runs agents in Vercel Sandbox on GitHub repositories (set SANDBOX_DRIVER=vercel).");
  }
  if (repo.fullName.startsWith("local:") && DRIVER === "vercel") throw new Error("Local folders can't be used with Vercel Sandbox. Connect a GitHub repo.");

  if (DRIVER === "vercel") {
    handle = await V.ensure(taskId, repo, branch, ghToken, existing, paused);
    await sh(handle, `git config user.email "agent@plexus.local" && git config user.name "Plexus agent" && git checkout -q -B ${q(branch)}`);
    return handle;
  }

  if (DRIVER === "local") {
    const dir = join(ROOT, short(taskId));
    handle = `local:${dir}`;
    if (existsSync(join(dir, ".git"))) return handle;
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(`${dir}.env.json`, JSON.stringify(env));
    if (repo.fullName.startsWith("local:")) {
      cpSync(repo.fullName.slice(6), dir, { recursive: true, filter: (s) => !s.includes("/node_modules/") });
    } else {
      const r = await spawnCollect("git", ["clone", "--depth", "50", "-b", repo.defaultBranch, authUrl(remote(repo), ghToken), dir], { timeoutMs: 300_000 });
      if (r.code !== 0) throw new Error(`clone failed: ${r.out.replaceAll(ghToken ?? "\u0000", "***").slice(-800)}`);
      await sh(handle, `git remote set-url origin ${plainUrl(remote(repo))}`);
    }
  } else {
    const name = `plexus-task-${short(taskId)}`;
    handle = `docker:${name}`;
    const running = await docker(["inspect", "-f", "{{.State.Running}}", name]).then((s) => s.trim() === "true").catch(() => false);
    if (running) return handle;
    await docker(["rm", "-f", name]).catch(() => {});
    await docker([
      "run", "-d", "--name", name, "--label", "plexus=1",
      "--memory", "3g", "--cpus", "1.5", "--pids-limit", "1024", "--security-opt", "no-new-privileges",
      "-p", `127.0.0.1::${repo.previewPort}`, "-w", "/work",
      ...Object.entries({ ...env, PORT: String(repo.previewPort), CI: "1" }).flatMap(([k, v]) => ["-e", `${k}=${v}`]),
      repo.image, "sleep", "infinity",
    ], 600_000);
    if (repo.fullName.startsWith("local:")) {
      await docker(["cp", `${repo.fullName.slice(6)}/.`, `${name}:/work`], 120_000);
    } else {
      const r = await sh(handle, `git clone --depth 50 -b ${q(repo.defaultBranch)} ${q(authUrl(remote(repo), ghToken))} /tmp/repo && cp -a /tmp/repo/. /work && rm -rf /tmp/repo && git remote set-url origin ${plainUrl(remote(repo))}`, 300_000);
      if (r.code !== 0) throw new Error(`clone failed: ${r.out.replaceAll(ghToken ?? "\u0000", "***").slice(-800)}`);
    }
    await sh(handle, "git config --global --add safe.directory /work");
  }

  await sh(handle, `[ -d .git ] || (git init -q -b ${q(repo.defaultBranch)} && git add -A && git -c user.email=f@x -c user.name=f commit -qm init)`);
  await sh(handle, `git config user.email "agent@plexus.local" && git config user.name "Plexus agent" && git checkout -q -B ${q(branch)}`);
  return handle;
}

function portOpen(port: number) {
  return new Promise<boolean>((res) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); res(true); });
    s.once("error", () => res(false));
    s.setTimeout(1000, () => { s.destroy(); res(false); });
  });
}

/** Wait until the preview port accepts connections; fail early with the server log if it dies. */
async function waitForPreview(handle: string, port: number, alive: () => Promise<boolean>, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await portOpen(port)) return;
    if (!(await alive())) throw new Error(`Preview server exited:\n${(await devLog(handle)).slice(-1500)}`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`Preview server didn't open port ${port} within ${timeoutMs / 1000}s:\n${(await devLog(handle)).slice(-1500)}`);
}

/** Run setup once, then (re)start the dev server in the background. Returns the preview URL once it answers. */
export async function startPreview(handle: string, repo: RepoCfg) {
  if (isVercel(handle)) {
    const done = await sh(handle, "test -f .git/plexus_setup_done && echo __plexus_yes__", 15_000);
    if (!done.out.includes("__plexus_yes__")) {
      const s = await sh(handle, `${repo.setupScript} && touch .git/plexus_setup_done`, 900_000);
      if (s.code !== 0) throw new Error(`setup failed:\n${s.out.slice(-2000)}`);
    }
    return V.startPreview(handle, repo);
  }
  const done = await sh(handle, "test -f .git/plexus_setup_done && echo __plexus_yes__", 5_000);
  if (!done.out.includes("__plexus_yes__")) {
    const s = await sh(handle, `${repo.setupScript} && touch .git/plexus_setup_done`, 900_000);
    if (s.code !== 0) throw new Error(`setup failed:\n${s.out.slice(-2000)}`);
  }
  const host = process.env.PREVIEW_HOST ?? "http://localhost";

  if (isLocal(handle)) {
    const dir = dirOf(handle);
    const pidFile = join(dir, ".git", "plexus_dev.pid");
    try { process.kill(-Number(readFileSync(pidFile, "utf8")), "SIGTERM"); } catch {}
    // Extra services (an API, a worker) start first, each in its own process group with its own log.
    for (const svc of repo.services ?? []) {
      const svcPid = join(dir, ".git", `plexus_svc_${svc.name}.pid`);
      try { process.kill(-Number(readFileSync(svcPid, "utf8")), "SIGTERM"); } catch {}
      const sp = spawn("bash", ["-lc", `${svc.command} > .git/plexus_svc_${svc.name}.log 2>&1`], { cwd: dir, env: localEnv(dir), detached: true, stdio: "ignore" });
      sp.unref();
      writeFileSync(svcPid, String(sp.pid));
    }
    if ((repo.services ?? []).length) await new Promise((r) => setTimeout(r, 2000));
    const port = await freePort();
    const p = spawn("bash", ["-lc", `${repo.devCommand} > .git/plexus_dev.log 2>&1`], {
      cwd: dir, env: { ...localEnv(dir), PORT: String(port) }, detached: true, stdio: "ignore",
    });
    p.unref();
    writeFileSync(pidFile, String(p.pid));
    let exited = false;
    p.once("exit", () => { exited = true; });
    await waitForPreview(handle, port, async () => !exited);
    return `${host}:${port}`;
  }

  for (const svc of repo.services ?? []) {
    await sh(handle, `pkill -f plexus-svc-${svc.name} || true; nohup bash -c ${q(`exec -a plexus-svc-${svc.name} ${svc.command}`)} > /tmp/svc-${svc.name}.log 2>&1 &`, 10_000);
  }
  await sh(handle, `pkill -f plexus-dev || true; nohup bash -c ${q(`exec -a plexus-dev ${repo.devCommand}`)} > /tmp/dev.log 2>&1 &`, 10_000);
  const port = (await docker(["port", ctrOf(handle), String(repo.previewPort)])).trim().split("\n")[0]?.split(":").pop();
  await waitForPreview(handle, Number(port), async () => (await sh(handle, "pgrep -f plexus-dev >/dev/null && echo __plexus_up__", 5_000)).out.includes("__plexus_up__"));
  return `${host}:${port}`;
}

export async function devLog(handle: string) {
  if (isVercel(handle)) return V.devLog(handle);
  return (await sh(handle, `tail -c 4000 ${isLocal(handle) ? ".git/plexus_dev.log" : "/tmp/dev.log"} 2>/dev/null`, 5_000)).out;
}

/** Diff against the base branch, including new files. */
export async function diff(handle: string, base: string) {
  const r = await sh(handle, `git add -A -N . && git diff --no-color ${q(base)} -- . ':!package-lock.json' ':!pnpm-lock.yaml' ':!yarn.lock' | head -c 400000`, 30_000);
  return r.out;
}

export async function changedFiles(handle: string, base: string) {
  const r = await sh(handle, `git add -A -N . && git diff --stat --no-color ${q(base)} -- . | tail -40`, 30_000);
  return r.out;
}

export async function commitAndPush(handle: string, repo: RepoCfg, branch: string, message: string, ghToken: string, author?: { name: string; email: string } | null) {
  // Credit the person who launched the work, with the agent as co-author; or the agent alone.
  const who = author ? `-c user.name=${q(author.name)} -c user.email=${q(author.email)} ` : "";
  const body = author ? `${message}\n\nCo-authored-by: Plexus agent <agent@plexus.local>` : message;
  const r = await sh(handle, [
    "git add -A",
    `(git diff --cached --quiet || git ${who}commit -qm ${q(body)})`,
    `git push -f ${q(authUrl(remote(repo), ghToken))} HEAD:refs/heads/${branch} 2>&1`,
  ].join(" && "), 120_000);
  if (r.code !== 0) throw new Error(`push failed: ${r.out.replaceAll(ghToken, "***").slice(-800)}`);
}

/** Screenshot the preview with the host's Chrome (headless). */
export function hasChrome() {
  try { chromePath(); return true; } catch { return false; }
}

function chromePath() {
  const chrome = process.env.CHROME_PATH ?? ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].find((p) => existsSync(p));
  if (!chrome) throw new Error("No Chrome found for QA captures (set CHROME_PATH)");
  return chrome;
}

/**
 * Record a short walkthrough video of the preview: load, then scroll through the page.
 * Returns the path of the .webm file inside outDir.
 */
export async function recordVideo(previewUrl: string, outDir: string, width = 1280, height = 800) {
  const executablePath = chromePath();
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath, args: ["--no-sandbox", "--disable-gpu"] });
  try {
    const ctx = await browser.newContext({ viewport: { width, height }, recordVideo: { dir: outDir, size: { width, height } } });
    const page = await ctx.newPage();
    await page.goto(previewUrl, { waitUntil: "load", timeout: 60_000 });
    await page.waitForTimeout(1500);
    const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    for (let y = 0; y < Math.min(total, 4000); y += 300) {
      await page.mouse.wheel(0, 300);
      await page.waitForTimeout(350);
    }
    await page.waitForTimeout(800);
    await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
    await page.waitForTimeout(1200);
    const video = page.video();
    await ctx.close();
    return video ? await video.path() : null;
  } finally {
    await browser.close();
  }
}

export async function screenshot(previewUrl: string, outPath: string, width = 1280, height = 800) {
  const chrome = chromePath();
  const r = await spawnCollect(chrome, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
    `--window-size=${width},${height}`, "--virtual-time-budget=8000", `--screenshot=${outPath}`, previewUrl,
  ], { timeoutMs: 90_000 });
  if (!existsSync(outPath)) throw new Error(r.out.slice(-600) || "screenshot failed");
}

export async function destroy(handle: string | null | undefined) {
  if (!handle) return;
  if (isVercel(handle)) return V.destroy(handle);
  if (isLocal(handle)) {
    const dir = dirOf(handle);
    try { process.kill(-Number(readFileSync(join(dir, ".git", "plexus_dev.pid"), "utf8")), "SIGTERM"); } catch {}
    // Stop any extra services too.
    try {
      for (const f of readdirSync(join(dir, ".git")).filter((f) => /^plexus_svc_.+\.pid$/.test(f))) {
        try { process.kill(-Number(readFileSync(join(dir, ".git", f), "utf8")), "SIGTERM"); } catch {}
      }
    } catch { /* no .git yet */ }
    rmSync(dir, { recursive: true, force: true });
    rmSync(`${dir}.env.json`, { force: true });
  } else {
    await docker(["rm", "-f", ctrOf(handle)]).catch(() => {});
  }
}
