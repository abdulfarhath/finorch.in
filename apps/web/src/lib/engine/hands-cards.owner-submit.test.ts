// D-integ-review2 (closes SHORTCUTS 378): the owner's way out of an ended government run that still owes the Submit. Code-built.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GOV_SUBMIT_TERMS } from "@orchesh/shared";
import { parseTemplate } from "../../components/templates/parse";
import { ownerSubmitCard } from "./hands-cards";

const RUN = "01a25a14-af0f-7c3d-a4e7-411f4890a0e4";

test("[I submitted it] / [Nothing to submit]: a valid card, the run's id on both, the skill's name cleaned of markdown", () => {
  const c = ownerSubmitCard(RUN, "**file** [the] `return`");
  const r = parseTemplate(c);
  assert.ok(r.ok, "the card passes the card schema");
  const d = c.data as { markdown: string; buttons: { label: string; action: { type: string; runId: string; submitted: boolean } }[] };
  assert.deepEqual(d.buttons.map((b) => [b.label, b.action.type, b.action.runId, b.action.submitted]), [
    [GOV_SUBMIT_TERMS.submitted, "owner_submit", RUN, true], [GOV_SUBMIT_TERMS.nothing, "owner_submit", RUN, false],
  ]);
  assert.match(d.markdown, /^\*\*file the return\*\* ended on a government portal/);
  assert.ok(d.markdown.endsWith(GOV_SUBMIT_TERMS.ask));
});
