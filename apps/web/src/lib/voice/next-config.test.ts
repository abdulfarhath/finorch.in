/**
 * U11 (D-170), D-rev17: next.config.ts turns the voice engine on only when '@huggingface/transformers' is in
 * apps/web/node_modules. It must work when Next runs from apps/web (pnpm --filter, the dev server) AND from the repo
 * root, with no import of app source and no import.meta.dirname (Next's config loader).
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const CONFIG = resolve(import.meta.dirname, "../../../next.config.ts");
const WEB = resolve(import.meta.dirname, "../../..");
let n = 0;

async function engineFlag(cwd: string): Promise<string | undefined> {
  const was = process.cwd();
  process.chdir(cwd);
  try {
    const m = (await import(`${pathToFileURL(CONFIG).href}?case=${++n}`)) as { default: { env?: Record<string, string> } };
    return m.default.env?.NEXT_PUBLIC_VOICE_ENGINE;
  } finally {
    process.chdir(was);
  }
}

function fakeWeb(dir: string, withPackage: boolean) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "next.config.ts"), "export default {};");
  if (withPackage) {
    mkdirSync(join(dir, "node_modules", "@huggingface", "transformers"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "@huggingface", "transformers", "package.json"), "{}");
  }
}

test("package in apps/web: '1' from the repo root and from apps/web; missing: '0'", async () => {
  const root = mkdtempSync(join(tmpdir(), "voice-cfg-"));
  try {
    fakeWeb(join(root, "apps", "web"), false);
    assert.equal(await engineFlag(root), "0");
    assert.equal(await engineFlag(join(root, "apps", "web")), "0");
    mkdirSync(join(root, "apps", "web", "node_modules", "@huggingface"), { recursive: true });
    assert.equal(await engineFlag(root), "0", "an empty folder is not the package");
    rmSync(join(root, "apps"), { recursive: true });
    fakeWeb(join(root, "apps", "web"), true);
    assert.equal(await engineFlag(root), "1");
    assert.equal(await engineFlag(join(root, "apps", "web")), "1");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("this repo: the flag matches whether the package is there (from root and from apps/web)", async () => {
  const there = existsSync(join(WEB, "node_modules", "@huggingface", "transformers", "package.json")) ? "1" : "0";
  assert.equal(await engineFlag(WEB), there);
  assert.equal(await engineFlag(resolve(WEB, "../..")), there);
});

test("the config imports no app source and does not use import.meta.dirname", () => {
  const src = readFileSync(CONFIG, "utf8");
  assert.doesNotMatch(src, /from "\.\/src\//);
  assert.doesNotMatch(src, /import\.meta\.dirname/);
});
