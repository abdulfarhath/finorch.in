/* global process, console, URLSearchParams, document, localStorage */
// D-fetchflow1: screenshots (light and dark, every state) and a short video of the fetch flow, from the dev-only page
// /dev/fetch-flow of a `next dev` server (scripted fixtures shaped like the real events). Run by
// .github/workflows/ui-shots.yml; it needs Playwright's Chromium. BASE = the dev server, OUT = the folder for the files.
import { mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

// localhost, not 127.0.0.1: next dev blocks its scripts for another origin (allowedDevOrigins), and the page would not run.
const BASE = process.env.BASE ?? "http://localhost:3200";
const OUT = process.env.OUT ?? "ui-shots";
const STATES = ["connect", "fetch", "read", "error", "done", "folded"];
const THEMES = ["dark", "light"];
mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch();
const url = (q) => `${BASE}/dev/fetch-flow?${new URLSearchParams(q)}`;

const errors = [];
/** The page must have run its script (hydrated): the theme attribute is the one asked for. */
async function shot(page, file, theme) {
  const panel = page.locator("[data-shot=panel]");
  await panel.waitFor({ timeout: 120_000 });
  await page.waitForFunction((t) => document.documentElement.getAttribute("data-theme") === t, theme, { timeout: 60_000 });
  // next dev's own badge is not part of the app
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(700); // fonts and the first animation frame
  await panel.screenshot({ path: join(OUT, file), animations: "allow" });
  console.log("saved", file);
}

for (const theme of THEMES) {
  const ctx = await browser.newContext({ viewport: { width: 520, height: 820 }, deviceScaleFactor: 2, colorScheme: theme });
  await ctx.addInitScript((t) => localStorage.setItem("orchesh-theme", t), theme);
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  for (const state of STATES) {
    await page.goto(url({ state, theme }), { waitUntil: "networkidle", timeout: 180_000 });
    await shot(page, `fetch-flow-${theme}-${state}.png`, theme);
  }
  // A tapped source lists the names it read (titles only).
  await page.goto(url({ state: "done", theme }), { waitUntil: "networkidle" });
  await page.locator(".ff-src").first().click();
  await shot(page, `fetch-flow-${theme}-list.png`, theme);
  // Reduced motion: no moving dots, the same states as marks.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(url({ state: "read", theme }), { waitUntil: "networkidle" });
  await shot(page, `fetch-flow-${theme}-read-reduced-motion.png`, theme);
  await ctx.close();
}

// The whole sequence as a video, both themes.
for (const theme of THEMES) {
  const dir = join(OUT, `video-${theme}`);
  const ctx = await browser.newContext({ viewport: { width: 520, height: 720 }, colorScheme: theme, recordVideo: { dir, size: { width: 520, height: 720 } } });
  await ctx.addInitScript((t) => localStorage.setItem("orchesh-theme", t), theme);
  const page = await ctx.newPage();
  // Compile first (not filmed twice): the page is warm from the stills.
  await page.goto(url({ play: "1", theme }), { waitUntil: "networkidle", timeout: 180_000 });
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(16_000);
  await ctx.close();
  const f = readdirSync(dir).find((n) => n.endsWith(".webm"));
  if (f) renameSync(join(dir, f), join(OUT, `fetch-flow-${theme}.webm`));
  console.log("saved", `fetch-flow-${theme}.webm`);
}
await browser.close();
if (errors.length) console.log("page errors:\n" + [...new Set(errors)].join("\n"));
