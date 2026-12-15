import assert from "node:assert/strict";
import { test } from "node:test";

test("panel spec 4: the side panel never offers a send button for a draft gate", async () => {
  const { draftGateWords } = await import("./draft-card.ts");
  const w = draftGateWords("web.whatsapp.com");
  assert.equal(w.button, undefined);
  assert.match(w.line, /card in the FINORCH chat/);
  assert.match(w.line, /Only that button sends it, with your edits/);
});
