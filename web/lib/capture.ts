/**
 * QA captures of a task's preview: screenshots and a short walkthrough.
 * Uses the machine's Chrome when there is one (the laptop worker), otherwise a serverless
 * Chromium build, so captures also work when agents run on Vercel. Captures are taken from
 * Plexus's side, not inside the sandbox, against the preview's public URL.
 */
import { existsSync, writeFileSync } from "node:fs";
import type { Browser } from "playwright-core";

const LOCAL_CHROME = [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe"].filter(Boolean) as string[];

const localChrome = () => LOCAL_CHROME.find((p) => existsSync(p));
export const canCapture = () => !!localChrome() || !!process.env.VERCEL;

async function launch(): Promise<{ browser: Browser; serverless: boolean }> {
  const { chromium } = await import("playwright-core");
  const local = process.env.CAPTURE_SERVERLESS ? undefined : localChrome();
  if (local) return { browser: await chromium.launch({ executablePath: local, args: ["--no-sandbox", "--disable-gpu"] }), serverless: false };
  const sc = (await import("@sparticuz/chromium")).default;
  return { browser: await chromium.launch({ executablePath: await sc.executablePath(), args: sc.args, headless: true }), serverless: true };
}

async function open(browser: Browser, url: string, width: number, height: number, video?: string, headers?: Record<string, string>) {
  const ctx = await browser.newContext({ viewport: { width, height }, ...(headers ? { extraHTTPHeaders: headers } : {}), ...(video ? { recordVideo: { dir: video, size: { width, height } } } : {}) });
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: "load", timeout: 60_000 });
  await page.waitForTimeout(1500);
  return { ctx, page };
}

export async function screenshot(url: string, outPath: string, width = 1280, height = 800, headers?: Record<string, string>) {
  const { browser } = await launch();
  try {
    const { ctx, page } = await open(browser, url, width, height, undefined, headers);
    await page.screenshot({ path: outPath });
    await ctx.close();
  } finally { await browser.close(); }
}

/**
 * Record a walkthrough: load the page, scroll through it, scroll back. A .webm video with a local
 * Chrome; an animated .gif of frames on serverless Chromium (it has no video encoder).
 */
export async function walkthrough(url: string, outDir: string, headers?: Record<string, string>): Promise<{ path: string; ext: "webm" | "gif" } | null> {
  const { browser, serverless } = await launch();
  try {
    if (!serverless) {
      const { ctx, page } = await open(browser, url, 1280, 800, outDir, headers);
      await scroll(page, async () => {});
      const video = page.video();
      await ctx.close();
      return video ? { path: await video.path(), ext: "webm" } : null;
    }
    const W = 800, H = 500;
    const { ctx, page } = await open(browser, url, W, H, undefined, headers);
    const frames: Buffer[] = [];
    const grab = async () => { frames.push(await page.screenshot({ type: "jpeg", quality: 70 })); };
    await grab();
    await scroll(page, grab);
    await ctx.close();
    const { GIFEncoder, quantize, applyPalette } = await import("gifenc");
    const jpeg = (await import("jpeg-js")).default;
    const gif = GIFEncoder();
    for (const f of frames.slice(0, 24)) {
      const { data, width, height } = jpeg.decode(f, { useTArray: true });
      const palette = quantize(data, 256);
      gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: 450 });
    }
    gif.finish();
    const path = `${outDir}/walkthrough-${Date.now()}.gif`;
    writeFileSync(path, gif.bytes());
    return { path, ext: "gif" };
  } finally { await browser.close(); }
}

async function scroll(page: import("playwright-core").Page, each: () => Promise<void>) {
  const total = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  for (let y = 0; y < Math.min(total, 4000); y += 300) {
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(350);
    await each();
  }
  await page.waitForTimeout(600);
  await page.evaluate(() => scrollTo({ top: 0, behavior: "smooth" }));
  await page.waitForTimeout(900);
  await each();
}
