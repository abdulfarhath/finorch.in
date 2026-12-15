// D-pop7c (live run 7, httpbin-submit): options the order names are chosen before Submit; the echo after it is value-blind.
// httpbin.org/forms/post as served (trimmed), through the real page reader (jsdom -> fromDom -> snapshot).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fromDom, snapshot, type DomLike } from "@orchesh/snapshot";
import { ORDER_CHOICES_NOTE, unchosenOrderChoices } from "./order-choices";

const { JSDOM } = createRequire(new URL("../../../package.json", import.meta.url))("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { body: unknown } } };
};
const page = (html: string) => snapshot(fromDom(new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as DomLike), { url: "https://httpbin.org/forms/post" }).snapshot;

const PIZZA = (checked: string[] = []) => `<form method="post" action="/post">
<p><label>Customer name: <input name="custname"></label></p><p><label>Telephone: <input type=tel name="custtel"></label></p>
<p><label>E-mail address: <input type=email name="custemail"></label></p>
<fieldset><legend> Pizza Size </legend>${["small", "medium", "large"].map((v) => `<p><label> <input type=radio name=size value="${v}"${checked.includes(v) ? " checked" : ""}> ${v[0]!.toUpperCase()}${v.slice(1)} </label></p>`).join("")}</fieldset>
<fieldset><legend> Pizza Toppings </legend>${["bacon", "cheese", "onion", "mushroom"].map((v) => `<p><label> <input type=checkbox name="topping" value="${v}"${checked.includes(v) ? " checked" : ""}> ${v === "cheese" ? "Extra Cheese" : v[0]!.toUpperCase() + v.slice(1)} </label></p>`).join("")}</fieldset>
<p><label>Preferred delivery time: <input type=time name="delivery"></label></p><p><label>Delivery instructions: <textarea name="comments"></textarea></label></p>
<p><button>Submit order</button></p></form>`;

test("D-pop7c: the order's size and topping must be chosen before Submit", () => {
  const order = "on httpbin forms/post fill name Test User, medium, bacon and submit";
  assert.deepEqual(unchosenOrderChoices(order, page(PIZZA())), ["Medium", "Bacon"]);
  assert.deepEqual(unchosenOrderChoices(order, page(PIZZA(["medium"]))), ["Bacon"]);
  assert.deepEqual(unchosenOrderChoices(order, page(PIZZA(["medium", "bacon"]))), [], "both chosen: Submit goes");
  assert.deepEqual(unchosenOrderChoices("Open https://httpbin.org/forms/post, fill Customer name 'Test User', pick size Medium and topping Bacon, then press 'Submit order'.", page(PIZZA())), ["Medium", "Bacon"]);
  assert.match(ORDER_CHOICES_NOTE("press submit order", ["Medium", "Bacon"]), /"Medium", "Bacon".*CLICK each/);
});

test("D-pop7c: an order that names no option holds nothing (the vague level-4 order)", () => {
  assert.deepEqual(unchosenOrderChoices("httpbin pizza form bhejo Test User", page(PIZZA())), []);
  // A word inside another word or a value tag is no choice: "bacons", "[session.medium]".
  assert.deepEqual(unchosenOrderChoices("send bacons to [session.medium]", page(PIZZA())), []);
});
