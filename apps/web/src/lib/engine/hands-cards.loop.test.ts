// EXT / D-cc2 (7 Dec): the loop's approve card: one Yes for N sends, or one at a time, or No. Labels only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { approveCard } from "./hands-cards";

type Btn = { label: string; action: { type: string; gateId: string; cover?: boolean } };
const buttons = (c: ReturnType<typeof approveCard>) => (c.data as { buttons: Btn[] }).buttons;

test("a loop of 3 asks once: [Yes, 3] [one at a time] [No]", () => {
  const c = approveCard("r1", "g1", { label: "Send" }, "whatsapp.test", { count: 3, message: "Message", contact: "Contact" });
  assert.equal((c.data as { markdown: string }).markdown, "Send **Message** to **Contact**, 3 times?");
  const b = buttons(c);
  assert.deepEqual(b.map((x) => x.label), ["Yes, 3", "one at a time", "No"]);
  assert.equal(b[0]!.action.gateId, "g1");
  assert.equal(b[0]!.action.cover, true, "only [Yes, N] carries cover");
  assert.equal(b[1]!.action.cover, undefined);
  assert.equal(b[1]!.action.gateId, "g1");
  assert.equal(b[2]!.action.type, "reject_click");
});

test("no loop, or a loop of 1: the usual card (Click Send on the site?)", () => {
  for (const loop of [undefined, { count: 1 }]) {
    const c = approveCard("r1", "g1", { label: "Send" }, "whatsapp.test", loop);
    assert.ok(!buttons(c).some((x) => x.label.startsWith("Yes,")));
  }
});
