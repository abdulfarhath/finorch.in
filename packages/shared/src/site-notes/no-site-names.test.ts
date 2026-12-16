// D-sites (owner, 16 Dec 2026): "General rules only: take site-specific rules out of the AI prompts and the shared engine.
// One file per site: each site fix in its own site-notes module that loads only on that host." This guard fails when a
// site name or host appears in product code or a prompt outside this folder, so a fix tuned on one site cannot slip back
// into the general engine and a test site's answer cannot leak into the model through a prompt example.
//
// What is scanned: every .ts / .tsx / .mjs file under apps/web/src, apps/extension/src and packages/*/src, and every
// prompts/system/*.md. Code, strings AND comments count: a comment that names a site is how a site rule hides. A bare run
// reference is fine ("live run 7", "run 01a25c98"); a case id that names a site ("yt-play-l2") is not.
//
// What is NOT scanned (the allow-list):
//   - packages/shared/src/site-notes/**   the one home of site facts (one file per site)
//   - *.test.ts / *.test.tsx              tests name real sites on purpose (markup trimmed from live pages)
//   - apps/web/src/bench/**               the bench harness, its scenarios and proofs (test fixtures)
//   - *.fixtures.ts and fixtures/ folders test data
//   - packages/db/src/seed.ts             the demo seed (W7 demo data: the owner's test site is an allowed rule there)
//   - apps/simulator/**, evals/           not under a scanned root: the test portal, the evals and the live-site harness
// Exact exceptions (EXCEPT below): a public hosting suffix in the shared registrable-domain list (same-site.ts), and two
// third-party source links that W8 asks for (a header note naming the project the shape or spec comes from).
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";

const ROOT = new URL("../../../../", import.meta.url).pathname;

/** Site names, hosts and site-named case ids. Case-insensitive. */
const SITE_TERMS = new RegExp([
  "youtube", "youtu\\.be", "whatsapp", "amazon", "myntra", "flipkart", "wikipedia", "wikimedia", "wiktionary", "demoqa",
  "automation ?exercise", "httpbin", "herokuapp", "the-internet", "github\\.com", "weather\\.com", "\\bbbc\\b", "developer\\.mozilla",
  "\\bmdn\\b", "nodejs\\.org", "\\b(?:yt|wiki|ae|gh|ti)-[a-z]",
].join("|"), "i");

/** file (from the repo root) -> exact substrings that may stay there, with the reason. */
const EXCEPT: Record<string, { text: string; why: string }[]> = {
  "packages/shared/src/same-site.ts": [
    { text: "\"herokuapp.com\"", why: "a public hosting suffix (every subdomain is another owner's site), not a site rule" },
    { text: "\"amazonaws.com\"", why: "a public hosting suffix" },
    { text: "\"s3.amazonaws.com\"", why: "a public hosting suffix" },
  ],
  "apps/web/src/lib/recorder-json.ts": [{ text: "https://github.com/puppeteer/replay", why: "W8 third-party note: the schema's source" }],
  "apps/web/src/lib/api/webhook-sign.ts": [{ text: "https://github.com/standard-webhooks/standard-webhooks", why: "W8 third-party note: the spec's source" }],
};

const SCAN_ROOTS = ["apps/web/src", "apps/extension/src", ...readdirSync(join(ROOT, "packages")).map((p) => `packages/${p}/src`)];
const SKIP = [
  /^packages\/shared\/src\/site-notes\//, /\.test\.tsx?$/, /^apps\/web\/src\/bench\//, /\.fixtures\.ts$/, /(^|\/)fixtures\//,
  /^packages\/db\/src\/seed\.ts$/, /(^|\/)node_modules\//, /(^|\/)dist\//,
];

function files(dir: string, out: string[] = []): string[] {
  let names: string[];
  try { names = readdirSync(join(ROOT, dir)); } catch { return out; }
  for (const n of names) {
    const rel = `${dir}/${n}`;
    if (SKIP.some((re) => re.test(rel))) continue;
    if (statSync(join(ROOT, rel)).isDirectory()) files(rel, out);
    else if (/\.(ts|tsx|mjs)$/.test(n)) out.push(rel);
  }
  return out;
}

function siteHits(): string[] {
  const all = [
    ...SCAN_ROOTS.flatMap((d) => files(d)),
    ...readdirSync(join(ROOT, "prompts/system")).filter((f) => f.endsWith(".md")).map((f) => `prompts/system/${f}`),
  ];
  const hits: string[] = [];
  for (const rel of all) {
    const lines = readFileSync(join(ROOT, rel), "utf8").split("\n");
    lines.forEach((line, i) => {
      let l = line;
      for (const e of EXCEPT[rel] ?? []) l = l.split(e.text).join("");
      const m = SITE_TERMS.exec(l);
      if (m) hits.push(`${rel.split(sep).join("/")}:${i + 1}: "${m[0]}"`);
    });
  }
  return hits;
}

test("D-sites: no site name or host in the engine, the brain, the snapshot, the extension or a prompt (only in site-notes/)", () => {
  const hits = siteHits();
  assert.deepEqual(hits, [], `site names outside packages/shared/src/site-notes (move the fact to the site's note, or word it as the general case):\n${hits.join("\n")}`);
});

test("D-sites: the guard sees what it must (its own terms and roots work)", () => {
  for (const s of ["web.whatsapp.com", "YouTube Mix", "en.wikipedia.org", "demoqa.com", "httpbin.org/forms/post", "the-internet.herokuapp.com", "github.com/x/y", "weather.com", "MDN", "nodejs.org", "yt-play-l2", "wiki-edit", "automationexercise.com", "www.amazon.in", "myntra"]) assert.match(s, SITE_TERMS, s);
  for (const s of ["live run 7", "run 01a25c98", "a video site", "example-shop.test", "github.io", "bbcode", "type-check", "the internet"]) assert.doesNotMatch(s, SITE_TERMS, s);
  assert.ok(SCAN_ROOTS.includes("packages/snapshot/src") && SCAN_ROOTS.includes("apps/extension/src"));
  assert.ok(files("apps/web/src/lib/engine").includes("apps/web/src/lib/engine/training.ts"));
  assert.ok(!files("packages/shared/src").some((f) => f.includes("/site-notes/")), "the site-notes folder is the allowed home");
});
