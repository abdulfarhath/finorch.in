/**
 * CORE2-0 bench, Part J regression (D-cc1 login fill, D-cc2 Submit on Yes): the /lite portal flow (login with
 * captcha, 3 steps, Submit). The real liteRoute (apps/simulator/src/lite.ts) serves portal.test in process.
 */
import "../harness/env";
import assert from "node:assert/strict";
import { SIM } from "../../../../simulator/src/pages";
import { lastCard, lastRun, runSkill, savedSubagent } from "../harness/flows";
import { scenario } from "../harness/scenario";

const VALUES = {
  "session.username": { value: SIM.username, label: "Username" },
  "session.legal_name": { value: "Fakecorp Testing", label: "Legal name of the business" },
  "session.pan": { value: "ABCPE1234F", label: "PAN" },
  "session.state": { value: "Karnataka", label: "State" },
  "session.address_line": { value: "1 Test Street", label: "Building and street" },
  "session.city": { value: "Testcity", label: "City" },
  "session.pin": { value: "560001", label: "PIN code" },
  "session.email": { value: "owner@bench.test", label: "Email address" },
  "session.mobile": { value: "9876543210", label: "Mobile number" },
};

scenario("lite:login-fill-captcha-submit-yes", { world: { values: VALUES }, invariants: { secrets: [SIM.password, SIM.captcha, "ABCPE1234F"] } }, async (w) => {
  await w.human.say("register my business on the portal");
  // D-cc1: code fills the user name (the AI names it) and the saved password; the user types the captcha.
  const pw = [...(await w.human.cards())].reverse().find((c) => c.t === "missing_data" && JSON.stringify(c.data).includes("password"));
  if (pw) {
    const key = ((pw.data.items as { key: string }[])[0]!).key;
    await w.human.answer({ [key]: SIM.password }, { keep: true });
  }
  const tab = w.ext.tab!;
  const pass = tab.document.querySelector<HTMLInputElement>('input[type="password"]');
  assert.ok(pass?.value === SIM.password, "code filled the saved password");
  assert.equal(tab.document.querySelector<HTMLInputElement>('input[name="username"]')?.value, SIM.username, "the user name is typed");
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
  // The three steps go by themselves. A LEARNING run stops before Submit (D-152 field review: the user submits).
  const run = (await lastRun(w))!;
  assert.equal(run.status, "ready_to_submit", "the learning run stops before Submit");
  assert.ok(await lastCard(w, "field_review"), "the chat shows what was typed before Submit");
  assert.match(w.ext.tab!.url, /\/lite\/submit$/);
  await w.human.tick('input[name="confirm"]');
  await w.human.pressInPage('button[type="submit"]');
  await w.human.action({ type: "field_review_confirm", runId: run.id });
  assert.match(w.ext.tab!.url, /\/lite\/result$/, "the application is submitted by the user");
  assert.equal((await lastRun(w))!.status, "done");
  await w.human.save("register on the portal");
  // REPLAY of the saved skill: login filled by code again, the user types the captcha, the steps replay, and Submit is
  // clicked by the extension only on [Yes] (D-cc2).
  const sub = await savedSubagent(w);
  const replay = (await runSkill(w, sub.id, "register my business on the portal"))!;
  // The replay's login gate: code fills the saved password as learning does (D-stop); the page has a captcha, so the user types it
  // and presses Login (code presses Login only on a page with no captcha or OTP).
  const login = w.ext.tab!.document.querySelector<HTMLInputElement>('input[type="password"]');
  assert.equal(login?.value, SIM.password, "the replay fills the saved password too");
  await w.human.typeInPage("#f_captcha", SIM.captcha);
  await w.human.pressInPage('button[type="submit"]');
  await w.human.pressContinue();
  const now = (await w.allRuns()).find((r) => r.id === replay.id)!;
  if (now.status === "ready_to_submit") await w.human.action({ type: "field_review_confirm", runId: replay.id });
  assert.ok(!w.ext.tab!.url.includes("/lite/result"), "the replay does not submit before Yes");
  assert.ok(await w.human.button("Yes"), "the replay asks \"Click Submit?\" [Yes]");
  // The declaration box is the user's (it was ticked by hand while learning, so it is not a saved step).
  await w.human.tick('input[name="confirm"]');
  await w.human.yes();
  assert.match(w.ext.tab!.url, /\/lite\/result$/, "submitted on Yes");
  assert.equal((await w.allRuns()).find((r) => r.id === replay.id)!.status, "done");
});
