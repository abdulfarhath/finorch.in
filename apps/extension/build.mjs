// Builds the unpacked extension into dist/ (A-10). APP_URL comes from the env or the repo .env.
import { build } from "esbuild";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { URL } from "node:url";

const root = import.meta.dirname;
const out = join(root, "dist");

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

rmSync(out, { recursive: true, force: true });
mkdirSync(out);

await build({
  entryPoints: ["background", "content", "sidepanel"].map((name) => join(root, "src", `${name}.ts`)),
  outdir: out,
  bundle: true,
  minify: true,
  format: "iife",
  platform: "browser",
  target: "chrome116",
  define: { __APP_URL__: JSON.stringify(app.origin) },
  legalComments: "none",
  logLevel: "warning",
});

const manifest = readFileSync(join(root, "static/manifest.json"), "utf8")
  .replaceAll("__APP_WS_ORIGIN__", wsOrigin)
  .replaceAll("__APP_ORIGIN__", app.origin);
writeFileSync(join(out, "manifest.json"), JSON.stringify(JSON.parse(manifest), null, 2));
// Hallmark look (F-07): stylesheets and soldier avatars copied from fix-kit/design into static/ (extension pages
// cannot load from the app origin; the CSP stays 'self' only).
for (const file of ["sidepanel.html", "sidepanel.css", "hallmark.css", "screens.css", "avatars"])
  cpSync(join(root, "static", file), join(out, file), { recursive: true });
