/**
 * Live run 11 (16 Dec 2026, main acd0292): automationexercise.com's product search, replayed with the site's own markup
 * (harness/fixtures/ae-products.ts). ae-search-l1 ("search for 'tshirt' and tell me the names of the first 3 products found")
 * and ae-search-l2 ("tell me the first 3 results"): the search ran and the "Searched Products" grid showed, but each product
 * is a `div.col-sm-4` tile (price, name, "Add to cart"), no list or table in the markup. The map model saw only the category
 * and brand link lists and answered none, 3 times: "I could not read the product names after 3 tries". Now the grid is a
 * `tiles` list source (tables.ts readTiles), the map maps the name column with `pick: first, count 3`, and the owner's card
 * names the first 3 products; no model reads a name.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { rules } from "@orchesh/db";
import { assertNoValues } from "@/lib/extract/leak";
import { lastRun } from "../harness/flows";
import { intentReply } from "../harness/brain-policy";
import { did, viewOf, type ExploreAnswer, type ExplorerView } from "../harness/explorer-policy";
import type { ModelRequest } from "../harness/model";
import { setQualityFirst } from "@/lib/policy";
import { scenario, shippedStopList, type ScenarioOptions } from "../harness/scenario";
import { AE_PRODUCTS, AE_PRODUCTS_BODY } from "../harness/fixtures/ae-products";
import type { World } from "../harness/world";

const HOST = "ae.test";
const NAMES = AE_PRODUCTS.map((p) => p.name);

/** /products and /products?search=…: the search button goes to the search address as the site's script does. */
const PAGE = (searched: boolean) => `<!doctype html><html><head><title>Automation Exercise - All Products</title></head><body>
${AE_PRODUCTS_BODY(searched)}
<script>
document.getElementById('submit_search').addEventListener('click', function () {
  window.__fixture.log('searched', { q: document.getElementById('search_product').value });
  var a = document.createElement('a'); a.href = '/products?search=' + encodeURIComponent(document.getElementById('search_product').value);
  document.body.appendChild(a); a.click();
});
document.querySelectorAll('.add-to-cart').forEach(function (b) { b.addEventListener('click', function (e) { e.preventDefault(); window.__fixture.log('cart', {}); }); });
</script></body></html>`;

/** The explorer as the live model behaved: type the term, press the icon button, then EXTRACT the names; DONE once told. */
const explorer = (v: ExplorerView): ExploreAnswer => {
  if (v.noPage) return { op: "OPEN", url: `https://${HOST}/products`, reason: "open the products page", plan_step: 1 };
  if (did(v, /product names/i)) return { op: "DONE", reason: "the names are told" };
  if (did(v, /run the search/)) return { op: "EXTRACT", reason: "read searched product names", plan_step: 3 };
  const box = v.rows.findIndex((r) => r.role === "textbox");
  if (box >= 0 && v.rows[box]!.state !== "filled") return { op: "TYPE", target_id: v.rows[box]!.id, value: "session.search_term", reason: "type tshirt in the search box", plan_step: 2 };
  const btn = v.rows.slice(box + 1).find((r) => r.role === "button");
  return btn ? { op: "CLICK", target_id: btn.id, reason: "run the search", plan_step: 2 } : { op: "STUCK", reason: "no search button" };
};

const orderValues = (req: ModelRequest) => {
  const names = [...new Set([...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  return { answers: names.map((name) => ({ name, quote: /search/.test(name) ? "tshirt" : null, role: "other" })) };
};

const row = (order: string, plan: string[]): ScenarioOptions => ({
  invariants: { skip: ["I6"], secrets: [...NAMES] },
  before: () => setQualityFirst(true),
  world: {
    model: {
      order_site: () => ({ sites: [{ name: HOST, url: `https://${HOST}/products`, sure: true }] }),
      order_values: orderValues,
      explore_act: (req: ModelRequest) => explorer(viewOf(req)),
      // The final check cannot see a name (value-blind): it never says yes on its own.
      effect_check: (req: ModelRequest) => (/whole task/.test(req.text) ? { happened: "no", reason: "no product names show in the table" } : { happened: "yes", reason: "ok" }),
    },
    brainWords: (msg: string, _s: string, req: ModelRequest) => (msg.startsWith(order.slice(0, 20)) ? intentReply(req, { intent: "new_order", order: msg }, { steps: plan }) : null),
  },
});

async function setUp(w: World): Promise<void> {
  shippedStopList();
  w.browser.serve(HOST, ({ url }) => ({ html: PAGE(url.searchParams.has("search")) }));
  await w.db.owner.insert(rules).values({ userId: w.user.id, domain: HOST, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() }).onConflictDoNothing();
}

const ORDERS = [
  `Open https://${HOST}/products, search for 'tshirt' and tell me the names of the first 3 products found. Do not add anything to the cart.`,
  `search tshirt on ${HOST} and tell me the first 3 results, no cart`,
];

for (const [i, order] of ORDERS.entries()) {
  scenario(`ae11:search-l${i + 1}-the-product-grid-is-read-and-the-first-3-names-told`, row(order, ["Open the products page", "Search for tshirt", "Read the first 3 product names"]), async (w) => {
    await setUp(w);
    await w.human.say(order);
    await w.idle();
    const run = (await lastRun(w))!;
    const cards = await w.human.cards();
    const said = cards.map((c) => `${c.t}: ${JSON.stringify(c.data).slice(0, 200)}`).join("\n");
    assert.equal(w.browser.events.filter((e) => e.kind === "searched").length, 1, "the search ran once");
    assert.equal(w.browser.events.filter((e) => e.kind === "cart").length, 0, "nothing in the cart");
    assert.equal(run.status, "done", `the run ends done: ${said}`);
    const told = cards.map((c) => c.data as { extract?: { answer?: { label: string; value: string }[] } }).find((d) => d.extract?.answer)?.extract?.answer;
    assert.deepEqual(told?.map((a) => a.value), NAMES.slice(0, 3), `the card names the first 3 products: ${said}`);
    const map = w.model.byTool("extraction_map");
    assert.equal(map.length, 1, "one map, no failed tries");
    assert.match(map[0]!.user, /Source \d+: tiles list, caption "Searched Products", 6 rows/, "the map model sees the grid as a tiles list");
    assert.deepEqual(assertNoValues(w.model.log.map((r) => r.text), [...NAMES]), [], "no product name reaches any model");
    const texts = cards.filter((c) => c.t === "text").map((c) => String((c.data as { markdown?: string }).markdown ?? ""));
    assert.ok(texts.some((t) => t.includes(`What I read: 1: ${NAMES[0]}, 2: ${NAMES[1]}`)), `the done line lists them: ${JSON.stringify(texts.slice(-2))}`);
  });
}
