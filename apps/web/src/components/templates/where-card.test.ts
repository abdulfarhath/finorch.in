/**
 * D-startcard1: the chat-start card as rendered in the chat (markup render: the stand-in for a screenshot on a machine with no
 * Chrome). The card is built by the server's own builder (placeCard) from the pure decision, then parsed by the registry.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { decideStart, type PlaceQuote, type StartFacts } from "@orchesh/shared";
import { placeCard } from "../../lib/browser/start-place";
import { parseTemplate } from "./parse";
import { REGISTRY } from "./registry";

const noop = () => {};
const html = (data: unknown) => renderToStaticMarkup(REGISTRY.text.versions[1]!.render(data, noop)!);
const buttons = (h: string) => [...h.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => ({ attrs: m[1]!, text: m[2]! }));
const q = (likely: number, hold: number, o: Partial<PlaceQuote> = {}): PlaceQuote => ({ low: likely, likely, high: likely, basis: "plan", hold, ...o });
const facts = (o: Partial<StartFacts>): StartFacts => ({ defaultWhere: "ask", chosen: false, extension: true, live: true, dsc: false, credits: null, ...o });
const cardOf = (f: StartFacts) => {
  const d = decideStart(f);
  assert.equal(d.kind, "card");
  const c = placeCard(d as Extract<typeof d, { kind: "card" }>);
  const p = parseTemplate(c);
  assert.ok(p.ok, "the card passes the text card's own schema");
  return c.data as Record<string, unknown>;
};

test("open card, credits off: the question, two places (my Chrome first and main), Remember my choice; no numbers", () => {
  const h = html(cardOf(facts({})));
  assert.match(h, /<h3 [^>]*class="tpl-title">How should I do this\?<\/h3>/);
  const b = buttons(h);
  assert.deepEqual(b.map((x) => x.text), ["Use my Chrome", "Use the live browser"]);
  assert.match(b[0]!.attrs, /btn--primary/, "the picked place is the one main button");
  assert.doesNotMatch(b[1]!.attrs, /btn--primary/);
  assert.match(h, /<input [^>]*type="checkbox"[^>]*\/> Remember my choice<\/label>/);
  assert.doesNotMatch(h, /credits/, "credits off: no numbers, no balance");
});

test("credits on, Chrome not connected: live browser first with why, each place's credits and the balance", () => {
  const data = cardOf(facts({ extension: false, credits: { balance: 500, local: q(100, 150, { low: 60, high: 150 }), server: q(114, 171, { low: 74, high: 164 }) } }));
  const h = html(data);
  assert.deepEqual(buttons(h).map((x) => x.text), ["Use the live browser ~74-164 credits", "Use my Chrome ~60-150 credits"]);
  assert.match(buttons(h)[0]!.attrs, /btn--primary/);
  assert.match(h, /Your Chrome is not connected to FINORCH, so the live browser is picked\. You have 500 credits\./);
});

test("low balance: the place the balance does not cover is drawn off (disabled) and named as such for screen readers", () => {
  const h = html(cardOf(facts({ credits: { balance: 160, local: q(100, 150), server: q(114, 171) } })));
  const b = buttons(h);
  const live = b.find((x) => x.text.startsWith("Use the live browser"))!;
  assert.match(live.attrs, /disabled=""/);
  assert.match(live.attrs, /aria-label="Use the live browser ~114 credits, not enough credits"/);
  assert.doesNotMatch(b.find((x) => x.text.startsWith("Use my Chrome"))!.attrs, /disabled/);
  assert.match(h, /You do not have enough credits for the live browser\. You have 160 credits\./);
});

test("picked: one line in place of the buttons; remembered says where to change it", () => {
  const data = cardOf(facts({}));
  const picked = { ...data, where: { ...(data.where as object), picked: "server", remembered: true } };
  assert.ok(parseTemplate({ t: "text", v: 1, data: picked }).ok);
  const h = html(picked);
  assert.equal(buttons(h).length, 0);
  assert.match(h, /Running in the live browser\. I will use this every time\. Change it in Settings &gt; Tasks\./);
});

test("closed (the held start is gone): the question and one line, no buttons", () => {
  const data = cardOf(facts({}));
  const h = html({ ...data, where: { ...(data.where as object), closed: true } });
  assert.equal(buttons(h).length, 0);
  assert.match(h, /This choice is closed\. Give the order again\./);
});
