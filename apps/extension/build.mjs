// Builds the unpacked extension into dist/ (A-10). APP_URL comes from the env or the repo .env.
import { context, transform } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";

const root = import.meta.dirname;
const out = join(root, "dist");
// src/manifest.ts (no imports) is shared with its test: node 22 does not load .ts, so esbuild strips the types here.
const { finalManifest } = await import(
  `data:text/javascript,${encodeURIComponent((await transform(readFileSync(join(root, "src/manifest.ts"), "utf8"), { loader: "ts", format: "esm" })).code)}`
);

try {
  process.loadEnvFile(join(root, "../../.env"));
} catch {
  // no .env: use the default below
}
const app = new URL(process.env.APP_URL ?? "http://localhost:3000");
if (app.protocol !== "https:" && app.hostname !== "localhost") {
  throw new Error(`APP_URL must be https outside localhost, got ${app.origin}`);
}
const wsOrigin = app.origin.replace(/^http/, "ws");
// Site access (DECISIONS_LOG D-96): `all` = the browser grants https sites at install (no per-site Allow click
// in the side panel); `ask` = optional host permissions + an Allow click per site. Either way the extension's code
// acts only on hosts on the server allow-list. Default: `all` for a localhost (developer) build, `ask` otherwise.
const siteAccess = process.env.ORCHESH_EXT_SITE_ACCESS?.trim() || (app.hostname === "localhost" ? "all" : "ask");
if (siteAccess !== "all" && siteAccess !== "ask") throw new Error(`ORCHESH_EXT_SITE_ACCESS must be all or ask, got ${siteAccess}`);

// A4: this build's id, `<short sha>[+dirty]@<MMDD-HHMMSS UTC>` (the shape of the app's build id, shared build-info.ts).
// The wire protocol is PROTOCOL_VERSION of @orchesh/shared, bundled in: it always matches the code built.
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
let sha = "nogit";
let dirty = "";
try {
  sha = git("rev-parse", "--short=7", "HEAD");
  dirty = git("status", "--porcelain", "--", ".", ":(exclude)dist") ? "+dirty" : "";
} catch {
  // no git: the id says so
}
const t = new Date();
const p2 = (n) => String(n).padStart(2, "0");
const extBuild = `${sha}${dirty}@${p2(t.getUTCMonth() + 1)}${p2(t.getUTCDate())}-${p2(t.getUTCHours())}${p2(t.getUTCMinutes())}${p2(t.getUTCSeconds())}`;
const watch = process.argv.includes("--watch");

rmSync(out, { recursive: true, force: true });
mkdirSync(out);

const ctx = await context({
  entryPoints: ["background", "content", "hook", "sidepanel", "tally-page", "grant"].map((name) => join(root, "src", `${name}.ts`)),
  outdir: out,
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  define: { __APP_URL__: JSON.stringify(app.origin), __SITE_ACCESS__: JSON.stringify(siteAccess), __EXT_BUILD__: JSON.stringify(extBuild) },
  legalComments: "none",
  logLevel: "warning",
});

await ctx.rebuild();
if (!watch) await ctx.dispose();

// Manifest (D-96 site access; C3a D-157: the Tally origins stay optional in every build): src/manifest.ts.
const m = finalManifest(readFileSync(join(root, "static/manifest.json"), "utf8"), { appOrigin: app.origin, wsOrigin, siteAccess });
writeFileSync(join(out, "manifest.json"), JSON.stringify(m, null, 2));
process.stdout.write(`extension built for ${app.origin}, site access: ${siteAccess}\n`);
// Hallmark look (F-07): stylesheets and soldier avatars copied from the kit design (now pre-cleanup-2026-12-06:archive/fix-kit-v3/design/css and docs/design/avatars) into static/ (extension pages
// cannot load from the app origin; the CSP stays 'self' only).
for (const file of ["sidepanel.html", "tally.html", "grant.html", "sidepanel.css", "hallmark.css", "screens.css", "avatars", "brand"])
  cpSync(join(root, "static", file), join(out, file), { recursive: true });
// A4 (D-core3-a4-4): `--watch` keeps esbuild running: every source change rebuilds dist/ (reload the extension in the
// browser after it; the app's dot and the side panel say when the build is out of date). Ctrl-C ends it.
if (watch) {
  await ctx.watch();
  process.stdout.write(`extension watch build ${extBuild}: rebuilds on every change (the build id is the one at start)\n`);
}
