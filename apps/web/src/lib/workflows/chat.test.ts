import assert from "node:assert/strict";
import { test } from "node:test";
import { skillDoc } from "../skills/similar-core";
import { matchWorkflow, type WorkflowText } from "./chat";

const gst: WorkflowText = { id: "w1", name: "Monthly GST workflow", labels: ["Download GSTR-2B", "Extract the table", "Email it to the client"] };
const fees: WorkflowText = { id: "w2", name: "Collect school fees", labels: ["Open the fee page", "Download the receipt"] };

test("an order that names a workflow by meaning starts it (no word list)", () => {
  assert.equal(matchWorkflow("run my monthly GST workflow", [gst, fees])?.id, "w1");
  assert.equal(matchWorkflow("do the monthly gst workflow now", [gst, fees])?.id, "w1");
  assert.equal(matchWorkflow("collect school fees workflow", [gst, fees])?.id, "w2");
});

test("an unrelated order, or no workflow at all, starts nothing", () => {
  assert.equal(matchWorkflow("message chinnu saying hi on whatsapp", [gst, fees]), null);
  assert.equal(matchWorkflow("play husn song on youtube", [gst, fees]), null);
  assert.equal(matchWorkflow("run my monthly GST workflow", []), null);
});

test("a saved skill that fits the order better wins over the workflow", () => {
  const skill = skillDoc({ name: "Download GSTR-2B", sites: ["gst.gov.in"], steps: [] });
  assert.equal(matchWorkflow("download GSTR-2B", [gst], [skill]), null);
  assert.equal(matchWorkflow("run my monthly GST workflow", [gst], [skill])?.id, "w1");
});

test("two workflows that fit about equally start none (the owner is not guessed for)", () => {
  const a: WorkflowText = { id: "a", name: "Monthly GST workflow", labels: [] };
  const b: WorkflowText = { id: "b", name: "Monthly GST workflow 2", labels: [] };
  assert.equal(matchWorkflow("run my monthly GST workflow", [a, b]), null);
});
