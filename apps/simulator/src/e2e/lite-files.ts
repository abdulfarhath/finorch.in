/// <reference lib="dom" />
// Real-browser check of the /lite file pages (feature #8). Needs only Playwright Chromium: it starts its own simulator.
//   pnpm --filter @orchesh/simulator e2e:files
// Logs in to /lite, downloads GSTR-2B (server download), the blob CSV and the challan, uploads that same file on
// /lite/upload and checks the "Uploaded:" line (name, size, sha256 prefix), then Submit and the acknowledgement download.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { SIM as LOGIN } from "../pages.ts";
import { gstr2bPdf, summaryCsv } from "../lite-files.ts";

const port = 4800 + Math.floor(Math.random() * 150);
const base = `http://localhost:${port}`;
const server = spawn("npx", ["tsx", "src/server.ts"], { cwd: import.meta.dirname + "/../..", env: { ...process.env, SIM_PORT: String(port) }, stdio: "ignore", detached: true });
try {
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + "/lite/login"); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  const browser = await chromium.launch({ executablePath: process.env.E2E_CHROMIUM || undefined }); // E2E_CHROMIUM: a preinstalled Chromium binary
  const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
  await page.goto(base + "/lite/login");
  await page.getByLabel("User name").or(page.locator('input[name="username"]')).first().fill(LOGIN.username);
  await page.locator('input[name="password"]').fill(LOGIN.password);
  await page.locator('input[name="captcha"]').fill(LOGIN.captcha);
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.goto(base + "/lite/returns");
  await page.selectOption("#f_period", "042026");
  const [d1] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download GSTR-2B" }).click()]);
  assert.equal(d1.suggestedFilename(), "GSTR2B_042026.pdf");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "litefiles-"));
  const file = path.join(dir, d1.suggestedFilename());
  await d1.saveAs(file); // the real file name, as a person would have it
  const bytes = fs.readFileSync(file);
  assert.deepEqual(bytes, gstr2bPdf("042026"));

  const [d2] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download summary (CSV)" }).click()]);
  assert.equal(d2.suggestedFilename(), "Summary_042026.csv");
  assert.equal(fs.readFileSync((await d2.path())!, "utf8"), summaryCsv("042026"));
  assert.ok(d2.url().startsWith("blob:"), "the CSV is a page-made blob: URL");

  await page.selectOption("#f_period", "052026");
  const [d3] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download challan" }).click()]);
  assert.equal(d3.suggestedFilename(), "Challan_052026.pdf");

  await page.goto(base + "/lite/upload");
  await page.getByLabel("Upload GSTR-2B (PDF)").setInputFiles(file);
  await page.getByRole("button", { name: "Upload", exact: true }).click();
  const sha = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const line = await page.getByRole("status").textContent();
  assert.ok(line!.startsWith("Uploaded: GSTR2B_042026.pdf ("), `name mismatch: ${line}`);
  assert.ok(line!.includes(`(${bytes.length} bytes, sha256 ${sha})`), `sha line mismatch: ${line}`);

  await page.getByRole("button", { name: "Submit", exact: true }).click();
  await page.getByText("ARN:").waitFor();
  const [d4] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download acknowledgement" }).click()]);
  assert.match(d4.suggestedFilename(), /^Acknowledgement_AK\d{12}\.pdf$/);
  assert.equal(fs.readFileSync((await d4.path())!).subarray(0, 5).toString(), "%PDF-");
  await browser.close();
  console.log("PASS lite files e2e");
} finally {
  if (server.pid) process.kill(-server.pid);
}
