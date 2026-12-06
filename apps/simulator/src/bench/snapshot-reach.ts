// Snapshot reach benchmark (SPEC-3 M12 item 4): per simulator page, the controls the value-blind snapshot finds versus
// the controls a user can click or type in (bench/reach.ts). Pages: every portal page state group the seed check walks
// (walk.ts, first state of each) plus the E2E fixtures /fixture/mail and /fixture/chat. Writes docs/bench/snapshot-reach.md.
// Run with the simulator up: `pnpm sim`, then `pnpm --filter @orchesh/simulator run bench:reach`. Synthetic data only (B7).
// shortcut: no layout, so hidden = `hidden` / `display:none` only (jsdom) — upgrade: run reach() in headless Chrome with the extension's isHidden
import { mkdirSync, writeFileSync } from "node:fs";
import { chatFixture, mailFixture } from "../fixtures/index.ts";
import { BASE, walkPages } from "../walk.ts";
import { reach, reachReport } from "./reach.ts";

const html = new Map<string, string>();
// The bench needs no page signature: the state group key stands in (it differs per group, so the walk's promoter check holds).
await walkPages((_path, page, _state, key = _path) => {
  if (!html.has(key)) html.set(key, page);
  return key;
}, (m) => console.error(`walk: ${m}`));
html.set("/fixture/mail", mailFixture());
html.set("/fixture/chat", chatFixture());

const pages = Array.from(html, ([page, h]) => ({ page, rows: reach(h, BASE + page.replace(/ \(.*\)$/, "")) }));
const dir = new URL("../../../../docs/bench/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("snapshot-reach.md", dir), reachReport(pages, new Date().toISOString().slice(0, 10)));
for (const p of pages) {
  const missed = p.rows.filter((r) => !r.found).length;
  console.log(`${p.page}: ${p.rows.length - missed}/${p.rows.length} found${missed ? `, ${missed} missed` : ""}`);
}
console.log("wrote docs/bench/snapshot-reach.md");
