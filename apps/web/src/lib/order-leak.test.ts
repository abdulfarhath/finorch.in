/**
 * Bug of 6 Dec 2026: order 1 "play husn song on youtube" left session.search_query = "husn song" (from your order).
 * Order 2 "open whatsapp and send msg to chinnu saying hi" started a new training run in the same session; the
 * explorer saw the value as filled and typed "husn song" in the WhatsApp search, and the page text guard hid that
 * text, so the AI could not see why no chat matched.
 * Fix: values an earlier order gave are emptied at the next run start (forgetOrderValues); hidden page text is shown
 * as the value's name, not removed.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { withoutSessionText } from "./engine/explorer";
import { FROM_ORDER, staleOrderNames } from "./sessions";

test("a value an earlier order gave is stale; typed, file and empty values are not", () => {
  const rows = [
    { name: "session.search_query", label: `Search${FROM_ORDER}`, source: "ai_ask" as const, filled: true },
    { name: "session.full_name", label: "Full name", source: "ai_ask" as const, filled: true }, // the user typed it
    { name: "session.pan", label: "PAN", source: "upload" as const, filled: true }, // from a file
    { name: "session.city", label: `City${FROM_ORDER}`, source: "ai_ask" as const, filled: false }, // already empty
  ];
  assert.deepEqual(staleOrderNames(rows), ["session.search_query"]);
});

test("page text equal to a session value shows as the value name, not as a blank", () => {
  const snap = {
    els: [
      { id: "e1", role: "textbox", label: "husn song" },
      { id: "e2", role: "combobox", label: "Sort", selected: "husn song", options: ["Newest", "husn song"] },
      { id: "e3", role: "button", label: "Search" },
    ],
  } as unknown as Snapshot;
  const out = withoutSessionText(snap, new Map([[textHash("husn song"), "session.search_query"]]));
  const els = out.els as unknown as { label?: string; selected?: string; options?: string[] }[];
  assert.equal(els[0]!.label, "[session.search_query]");
  assert.equal(els[1]!.selected, "[session.search_query]");
  assert.deepEqual(els[1]!.options, ["Newest", "[session.search_query]"]);
  assert.equal(els[2]!.label, "Search");
  assert.ok(!JSON.stringify(out).includes("husn song"), "the value itself never reaches the AI (R2)");
});
