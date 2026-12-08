/** Feature #7 (D-ext4): the text card's `extract` attachment: schema + the one Download link. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { parseTemplate } from "./parse";
import { aiPick } from "../../lib/route-pick";
import { REGISTRY } from "./registry";

const ID = "00000000-0000-4000-8000-000000000001";
const noop = () => {};
const html = (data: unknown) => renderToStaticMarkup(REGISTRY.text.versions[1]!.render(data, noop)!);

test("a stored text card may carry an extract file id", () => {
  const r = parseTemplate({ t: "text", v: 1, data: { markdown: "Saved 25 rows.", extract: { fileId: ID } } }, { from: "stored" });
  assert.equal(r.ok, true);
});

test("the extract attachment takes only a file id (no name, no url)", () => {
  assert.equal(parseTemplate({ t: "text", v: 1, data: { markdown: "x", extract: { fileId: ID, url: "https://x.test/" } } }, { from: "stored" }).ok, false);
  assert.equal(parseTemplate({ t: "text", v: 1, data: { markdown: "x", extract: { fileId: "../etc" } } }, { from: "stored" }).ok, false);
});

test("the router drops the attachment from an AI text card (code only)", () => {
  const cat = { agents: [], subagents: [] } as unknown as Parameters<typeof aiPick>[0];
  const r = aiPick(cat, { t: "text", v: 1, data: { markdown: "x", extract: { fileId: ID } } }, "order") as { card?: { data: object } };
  assert.ok(r.card);
  assert.ok(!("extract" in r.card.data));
});

test("the card shows one Download link to the file and nothing else", () => {
  const h = html({ markdown: "Saved 25 rows.", extract: { fileId: ID } });
  assert.ok(h.includes(`href="/api/extract/${ID}"`));
  assert.ok(h.includes("Download"));
  assert.equal((h.match(/<a /g) ?? []).length, 1);
  assert.ok(!html({ markdown: "Saved 25 rows." }).includes("/api/extract/"));
});
