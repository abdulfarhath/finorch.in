// Builds the unpacked extension into dist/ (A-10). APP_URL comes from the env or the repo .env.
import { context, transform } from "esbuild";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";
import { URL } from "node:url";

const root = import.meta.dirname;
// D-srv: the server browser builds its own copy (APP_URL of the engine it talks to) without touching dist/.
const out = process.env.EXT_OUT_DIR ? resolve(process.env.EXT_OUT_DIR) : join(root, "dist");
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
// Recomputed on every (re)build (esbuild onEnd below stamps it into the bundles in place of BUILD_MARK), so a `--watch`
// rebuild after a later commit carries its own id, not the one from when the watcher started.
const BUILD_MARK = "@@EXT_BUILD@@";
function buildId() {
  const t = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  return `${sha}${dirty}@${p2(t.getUTCMonth() + 1)}${p2(t.getUTCDate())}-${p2(t.getUTCHours())}${p2(t.getUTCMinutes())}${p2(t.getUTCSeconds())}`;
}
const watch = process.argv.includes("--watch");

rmSync(out, { recursive: true, force: true });
mkdirSync(out);

// After every build: stamp the build id, write the manifest and copy static/ (so --watch picks those up too).
const finish = {
  name: "finish",
  setup(b) {
    b.onStart(() => {
      // A4: sha/dirty are read again on each build (a commit or an edit since the watcher started changes them).
      try {
        sha = git("rev-parse", "--short=7", "HEAD");
        dirty = git("status", "--porcelain", "--", ".", ":(exclude)dist") ? "+dirty" : "";
      } catch {
        // no git: the id keeps what it had
      }
    });
    b.onEnd(() => {
      const id = buildId();
      for (const name of ["background", "content", "hook", "sidepanel", "tally-page", "grant"]) {
        const f = join(out, `${name}.js`);
        try {
          writeFileSync(f, readFileSync(f, "utf8").replaceAll(BUILD_MARK, id));
        } catch {
          // a failed build wrote no file: esbuild already reported it
        }
      }
      // Manifest (D-96 site access; C3a D-157: the Tally origins stay optional in every build): src/manifest.ts.
      const m = finalManifest(readFileSync(join(root, "static/manifest.json"), "utf8"), { appOrigin: app.origin, wsOrigin, siteAccess });
      writeFileSync(join(out, "manifest.json"), JSON.stringify(m, null, 2));
      // Hallmark look (F-07): stylesheets and soldier avatars copied from static/ (extension pages cannot load from the app origin; the CSP stays 'self' only).
      for (const file of ["sidepanel.html", "tally.html", "grant.html", "sidepanel.css", "hallmark.css", "screens.css", "avatars", "brand"])
        cpSync(join(root, "static", file), join(out, file), { recursive: true });
    });
  },
};

const ctx = await context({
  plugins: [finish],
  entryPoints: ["background", "content", "hook", "sidepanel", "tally-page", "grant"].map((name) => join(root, "src", `${name}.ts`)),
  outdir: out,
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  define: { __APP_URL__: JSON.stringify(app.origin), __SITE_ACCESS__: JSON.stringify(siteAccess), __EXT_BUILD__: JSON.stringify(BUILD_MARK) },
  legalComments: "none",
  logLevel: "warning",
});

await ctx.rebuild();
if (!watch) await ctx.dispose();

process.stdout.write(`extension built for ${app.origin}, site access: ${siteAccess}, build ${buildId()}\n`);
// A4 (D-core3-a4-4): `--watch` keeps esbuild running: every source change rebuilds dist/ (reload the extension in the
// browser after it; the app's dot and the side panel say when the build is out of date). Ctrl-C ends it.
if (watch) {
  await ctx.watch();
  process.stdout.write(`extension watch build ${buildId()}: rebuilds on every change (each rebuild stamps its own build id; manifest and static/ are copied again)\n`);
}
