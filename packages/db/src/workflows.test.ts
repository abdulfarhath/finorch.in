import assert from "node:assert/strict";
import { test } from "node:test";
import { workflowHash } from "./workflows.ts";
import { zWorkflowDefinition } from "@orchesh/shared";

const def = (label: string) => zWorkflowDefinition.parse({ blocks: [{ id: "b1", kind: "wait", label, minutes: 5 }] });

test("workflow hash: same definition, same hash; any change, a new hash (R8)", () => {
  assert.equal(workflowHash(def("Wait")), workflowHash(def("Wait")));
  assert.notEqual(workflowHash(def("Wait")), workflowHash(def("Wait a bit")));
});
