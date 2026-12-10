import assert from "node:assert/strict";
import { test } from "node:test";
import { CHOICE_TERMS } from "@orchesh/shared";
import { missingFooter } from "./missing-footer";

test("a choice card says FINORCH clicks the pick; a secret or personal value keeps the private line", () => {
  assert.equal(missingFooter([{ type: "choice" }]), CHOICE_TERMS.footerChoice);
  assert.equal(missingFooter([{ type: "password" }]), "Only you see it. The AI never does.");
  assert.equal(missingFooter([{ type: "pan" }]), CHOICE_TERMS.footerPrivate);
  assert.equal(missingFooter([{ type: "choice" }, { type: "text" }]), CHOICE_TERMS.footerPrivate, "a card that also asks a value keeps the private line");
});
