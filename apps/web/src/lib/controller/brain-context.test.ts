// CORE2-2 (SPEC-5 §6, A9; D-core2-2a): the brain gets the controller state + the allowed intents, and its tool enum IS
// the allowed list, in every state and mode. brain.md follows D-cc2 (the user approves, FINORCH clicks Send / Submit).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { loadPrompt, scanPii } from "@orchesh/ai-proxy";
import { ENUMS, type RunMode } from "@orchesh/shared";
import { brainTool, brainToolFor, zBrainOut } from "../brain/tools";
import { controllerText, intentTool, parseIntentOut } from "./brain-context";
import { INTENT_NAMES, type IntentName } from "./intent";
import { deriveState, STATE_KEYS, type ControllerFacts, type ControllerState, type StateKey } from "./state";
import { allowedIntents } from "./table";

function stateFor(key: StateKey, mode: RunMode | null): ControllerState {
  const wait = key.startsWith("wait:") ? (key.slice(5) as ControllerState["wait"]) : null;
  return {
    name: wait ? "waiting_user" : (key as ControllerState["name"]), wait, mode, runId: "6f1c2a4e-run", gateId: "g-77", gateKind: null,
    stuckLoad: false, secretField: false, parkKind: null, parkedRunId: null, chatSkill: true,
  };
}

type Schema = { properties: { intent: { properties: { intent: { enum: string[] } } } } };
/** The intent enum of the live brain's tool for one turn (brain_reply, lib/brain/tools.ts brainToolFor). */
const enumOf = (allowed: readonly IntentName[]) => (brainToolFor(allowed).input_schema as unknown as Schema).properties.intent.properties.intent.enum;
const intentEnumOf = (allowed: readonly IntentName[]) => (intentTool(allowed).input_schema as unknown as Schema).properties.intent.properties.intent.enum;

test("the tool enum is exactly allowedIntents, in every state x mode", () => {
  for (const mode of [null, ...ENUMS.runMode]) {
    for (const key of STATE_KEYS) {
      const s = stateFor(key, mode);
      const allowed = allowedIntents(s);
      assert.deepEqual(enumOf(allowed), allowed, `${mode} ${key}`);
      assert.deepEqual(intentEnumOf(allowed), allowed, `${mode} ${key} (brain_intent)`);
      const text = controllerText(s, allowed);
      // the text lists the allowed intents and no other
      for (const i of INTENT_NAMES) assert.equal(text.includes(`- ${i}:`), allowed.includes(i), `${mode} ${key} ${i}`);
      assert.ok(text.startsWith(`State: ${key}.`));
      assert.ok(!text.includes("6f1c2a4e") && !text.includes("g-77"), "no ids for the model");
      assert.deepEqual(scanPii([text]), []);
      assert.doesNotMatch(text, /session\./);
    }
  }
});

test("parseIntentOut: a disallowed or broken pick is refused (nothing runs)", () => {
  const s = deriveState({ run: { id: "r", status: "running", mode: "training" }, parkedRunId: null } satisfies ControllerFacts);
  const allowed = allowedIntents(s);
  assert.ok(!allowed.includes("approve"));
  assert.equal(parseIntentOut({ reply: "Sending now.", intent: { intent: "approve" } }, allowed), null, "no approve while working");
  assert.deepEqual(parseIntentOut({ reply: "I stop it.", intent: { intent: "stop" } }, allowed), { reply: "I stop it.", intent: { intent: "stop" } });
  assert.equal(parseIntentOut({ reply: "ok", intent: { intent: "steer" } }, allowed), null, "steer needs a hint");
  assert.equal(parseIntentOut({ reply: "", intent: { intent: "stop" } }, allowed), null);
  assert.equal(parseIntentOut("stop", allowed), null);
});

test("the tool is a forced-tool schema the prompt loader takes", () => {
  const p = loadPrompt("brain", intentTool(INTENT_NAMES));
  assert.equal(p.tool.name, "brain_intent");
  assert.equal(loadPrompt("brain", brainTool).tool.name, "brain_reply", "the live brain keeps brain_reply");
  const one = loadPrompt("brain", brainToolFor(["stop", "question"]));
  assert.equal(one.tool.name, "brain_reply");
  assert.deepEqual(enumOf(["stop", "question"]), ["stop", "question"]);
  assert.deepEqual(enumOf(INTENT_NAMES), [...INTENT_NAMES], "brainTool: every intent (run events, schema tests)");
  // the card tools only: no start / steer / pause / resume / stop / remember tool next to the intent
  const toolNames = (brainToolFor(INTENT_NAMES).input_schema as { properties: { tools: { items: { properties: { name: { enum: string[] } } } } } }).properties.tools.items.properties.name.enum;
  assert.deepEqual(toolNames, ["ask_value", "ask_choice", "use_connector", "none"]);
  assert.equal(zBrainOut.safeParse({ reply: "ok", tools: [] }).success, true, "a missing intent is allowed (the brain makes it question)");
});

test("A9: brain.md follows D-stop: a government / bank final Submit waits for Yes, other Sends are pressed; login per D-cc1", () => {
  const md = readFileSync(new URL("../../../../../prompts/system/brain.md", import.meta.url), "utf8");
  const section = md.slice(md.indexOf("# What is always the user's"), md.indexOf("# Tools"));
  assert.doesNotMatch(section, /final submit \/ send button\. The hands fill everything/i, "the old line 58 is gone");
  assert.doesNotMatch(section, /^Login, captcha/m, "login is not wholly the user's (D-cc1)");
  assert.match(section, /government or bank site: the app asks "Click Submit\?" on a card and clicks only\s+after the user presses Yes/);
  assert.match(section, /fills the user name and the saved password and presses Login when the page shows no captcha or\s+OTP/);
  assert.match(section, /Captcha, OTP, Aadhaar OTP, DSC, EVC and payment/);
  assert.match(section, /Send \/ Submit: on most sites the hands press it as the order says/);
  assert.doesNotMatch(section, /The final Send \/ Submit \/ File button: the app asks "Click Send\?"/, "an ordinary Send is no longer asked");
  assert.doesNotMatch(md, /"You press Send"/, "no plan step says the user presses Send");
  assert.doesNotMatch(md, /or type "done"/, "no done words taught to the user");
});

test("D-stop5: brain.md answers a general-knowledge question in words and never teaches a Yes for an ordinary Send", () => {
  const md = readFileSync(new URL("../../../../../prompts/system/brain.md", import.meta.url), "utf8");
  assert.doesNotMatch(md, /the population of X/, "a population question is no extract example (live run 4: it asked which site)");
  assert.match(md, /general-knowledge question that names no site, page or app/);
  assert.match(md, /"how many stars does the abc repo have": the code-hosting site that holds the repo/, "a fact that lives on one site stays a web task (D-sites: an invented example)");
  assert.doesNotMatch(md, /Say "Press keep this on the card" or "Press Yes on the card and I click Send"/, "no Yes taught for every Send");
  assert.match(md, /never ask the user for a Yes to it/);
  assert.doesNotMatch(md, /"Send after your Yes"\)/, "a plan step does not wait for a Yes on an ordinary Send");
  const route = readFileSync(new URL("../../../../../prompts/system/route-skill.md", import.meta.url), "utf8");
  assert.doesNotMatch(route, /the population of X/);
});
