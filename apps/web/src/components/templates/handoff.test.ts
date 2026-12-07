/**
 * M5 C4 / C6 (owner, 6 Dec 2026: "like Claude Code: when it needs me it shows ONE button saying 'sign in' …"):
 * the your_turn card has ONE primary button whose words name what the user did, one short line above it, and a
 * small "go to tab"; the run card shows one short present-tense working line from the current step's intent.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { autoGoOnWords, handoffChatLine, handoffWords, siteName, workingLine } from "./handoff";
import { zTemplateAction } from "./actions";
import { REGISTRY } from "./registry";

const ID = "00000000-0000-4000-8000-000000000001";
const noop = () => {};

test("J5: the ONE button per hand-off kind, like a Claude Code agent", () => {
  assert.equal(handoffWords("LOGIN", "services.gst.gov.in").button, "signed in");
  assert.equal(handoffWords("LOGIN", "web.whatsapp.com").button, "signed in");
  assert.equal(handoffWords("CAPTCHA", "services.gst.gov.in").button, "captcha done");
  assert.equal(handoffWords("OTP", null).button, "OTP done");
  assert.equal(handoffWords("AADHAAR", null).button, "OTP done");
  assert.equal(handoffWords("AADHAAR_OTP", null).button, "OTP done");
  assert.equal(handoffWords("PAYMENT", "www.myntra.com").button, "paid");
  assert.equal(handoffWords("SUBMIT", "services.gst.gov.in").button, "I submitted");
  assert.equal(handoffWords("DSC", null).button, "done");
  assert.equal(handoffWords("OTHER", null).button, "done");
  assert.equal(handoffWords("BLOCKED", null).button, "done");
  assert.equal(handoffWords("anything new", null).button, "done");
});

test("C4: Send on a mail or message site is \"I pressed Send\"", () => {
  assert.equal(handoffWords("SUBMIT", "web.whatsapp.com").button, "I pressed Send");
  assert.equal(handoffWords("SUBMIT", "mail.google.com").button, "I pressed Send");
  assert.equal(handoffWords("SUBMIT", "outlook.live.com").button, "I pressed Send");
});

test("J5: one sentence per kind says what to do, in the site (by its name)", () => {
  assert.equal(handoffWords("LOGIN", "services.gst.gov.in").line, "I filled your login. Type the captcha and press Login in the GST portal.");
  assert.equal(handoffWords("LOGIN", null).line, "I filled your login. Type the captcha and press Login in the site.");
  assert.equal(handoffWords("CAPTCHA", null).line, "Type the captcha in the site.");
  assert.equal(handoffWords("CAPTCHA", "services.gst.gov.in").line, "Type the captcha in the GST portal.");
  assert.equal(handoffWords("OTP", null).line, "Type the OTP you got in the site.");
  assert.equal(handoffWords("AADHAAR_OTP", null).line, "Type the Aadhaar OTP you got in the site.");
  assert.equal(handoffWords("PAYMENT", null).line, "Pay in the site. I never pay.");
  assert.equal(handoffWords("DSC", "services.gst.gov.in").line, "Sign with your DSC in the GST portal.");
  assert.equal(handoffWords("SUBMIT", "web.whatsapp.com").line, "Press Send in WhatsApp.");
  assert.equal(handoffWords("OTHER", null).line, "Do this step in the site.");
  for (const k of ["LOGIN", "OTP", "CAPTCHA", "PAYMENT", "SUBMIT", "DSC", "EVC", "GSK", "REVIEW", "OTHER"]) {
    const w = handoffWords(k, "services.gst.gov.in");
    assert.ok(w.line.length <= 90, `${k}: ${w.line}`);
    assert.doesNotMatch(w.line, /press the button|side panel|session\./, k);
  }
});

test("J5: a QR sign-in site (WhatsApp) is not told about a filled login or a captcha", () => {
  const w = handoffWords("LOGIN", "web.whatsapp.com");
  assert.equal(w.line, "Scan the QR code to sign in to WhatsApp.");
  assert.doesNotMatch(w.line, /filled|captcha/i);
});

test("C4: site names: known sites by name, else the host without www", () => {
  assert.equal(siteName("web.whatsapp.com"), "WhatsApp");
  assert.equal(siteName("mail.google.com"), "Gmail");
  assert.equal(siteName("accounts.google.com"), "Google");
  assert.equal(siteName("www.youtube.com"), "YouTube");
  assert.equal(siteName("www.example.org"), "example.org");
  assert.equal(siteName(null), "the site");
  assert.equal(siteName(""), "the site");
});

test("C6: working line: present tense, \"…\" at the end", () => {
  assert.equal(workingLine("search chinnu"), "searching chinnu…");
  assert.equal(workingLine("Open the chat with chinnu"), "opening the chat with chinnu…");
  assert.equal(workingLine("type hi in the message box"), "typing hi in the message box…");
  assert.equal(workingLine("click Send"), "clicking Send…");
  assert.equal(workingLine("submit the form"), "submitting the form…");
  assert.equal(workingLine("stop the video"), "stopping the video…");
  assert.equal(workingLine("choose the state"), "choosing the state…");
  assert.equal(workingLine("visit the page"), "visiting the page…");
  assert.equal(workingLine("see the list"), "seeing the list…");
  assert.equal(workingLine("tie the knot"), "tying the knot…");
  assert.equal(workingLine("waiting for the page"), "waiting for the page…");
});

test("C6: a session tag in the intent is dropped (no value, no value name)", () => {
  assert.equal(workingLine("type [session.search_query] in the search box"), "typing in the search box…");
  assert.equal(workingLine("search [session.contact_name]"), "searching…");
  assert.equal(workingLine("fill session.pan in PAN"), "filling in PAN…");
  assert.doesNotMatch(workingLine("type [session.msg] then [session.x_2]."), /session|\[|\]/);
});

test("C6: empty, long and odd intents", () => {
  assert.equal(workingLine(""), "working…");
  assert.equal(workingLine("   "), "working…");
  assert.equal(workingLine("[session.x]"), "working…");
  assert.equal(workingLine("search chinnu..."), "searching chinnu…");
  assert.equal(workingLine("search chinnu."), "searching chinnu…");
  const long = workingLine(`search ${"a".repeat(200)}`);
  assert.ok(long.length <= 60, long);
  assert.ok(long.endsWith("…"));
});

const buttons = (html: string) => [...html.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => ({ cls: m[1]!, text: m[2]! }));

test("C4: the your_turn card has ONE primary button named for the gate, and a small go to tab", () => {
  const data = {
    runId: ID, stepNo: 2, kind: "LOGIN", instructions: ["Your turn in the site tab: login."],
    facts: { runLabel: "run 0001", title: "whatsapp", who: "cyan", openedAt: "2026-12-06T10:00:00.000Z", deadlineAt: null, site: "web.whatsapp.com" },
  };
  const node = REGISTRY.your_turn.versions[1]!.render(data, noop);
  assert.ok(node, "renders");
  const html = renderToStaticMarkup(node);
  const b = buttons(html);
  const primary = b.filter((x) => x.cls.includes("btn--primary"));
  assert.equal(primary.length, 1);
  assert.equal(primary[0]!.text, "signed in");
  assert.ok(b.some((x) => x.text === "go to tab" && !x.cls.includes("btn--primary")));
  assert.match(html, /Scan the QR code to sign in to WhatsApp\./);
});

test("C4: a stuck step keeps its own words and the button says done", () => {
  const data = { runId: ID, stepNo: 3, kind: "OTHER", instructions: ["I could not do: open the chat.", "Do this one step yourself."] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  const primary = buttons(html).filter((x) => x.cls.includes("btn--primary"));
  assert.deepEqual(primary.map((x) => x.text), ["done"]);
  assert.match(html, /I could not do: open the chat\./);
});

test("C4: the your_turn card has an anchor the side panel links to", () => {
  const data = { runId: ID, stepNo: 1, kind: "CAPTCHA", instructions: ["x"] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  assert.match(html, new RegExp(`data-turn="${ID}"`));
});

test("C6: a running run card shows the working line; a waiting one does not", () => {
  const facts = (status: string, now?: string) => ({
    runLabel: "run 0001", title: "whatsapp", who: "cyan", mode: "training", status,
    steps: [{ no: 1, title: "open web.whatsapp.com", method: "ai", status: "done", tokens: null }],
    totalSteps: 1, tokens: 10, elapsedSec: 5, ...(now !== undefined ? { now } : {}),
  });
  const running = renderToStaticMarkup(REGISTRY.run_progress.versions[1]!.render({ runId: ID, facts: facts("running", "search [session.contact]") }, noop)!);
  assert.match(running, /searching…/);
  assert.doesNotMatch(running, /session\./);
  const waiting = renderToStaticMarkup(REGISTRY.run_progress.versions[1]!.render({ runId: ID, facts: facts("waiting_human", "search chinnu") }, noop)!);
  assert.doesNotMatch(waiting, /searching chinnu…/);
});

test("D4: the \"I know this one\" card: [run it] is the one primary, [learn again] beside it", () => {
  const data = { markdown: "I know this one: WhatsApp message.", known: { subagentId: ID, name: "WhatsApp message", taskText: "message chinnu" } };
  const acts: unknown[] = [];
  const node = REGISTRY.text.versions[1]!.render(data, (a) => acts.push(a));
  assert.ok(node, "renders");
  const html = renderToStaticMarkup(node);
  const b = buttons(html);
  assert.deepEqual(b.filter((x) => x.cls.includes("btn--primary")).map((x) => x.text), ["run it"]);
  assert.ok(b.some((x) => x.text === "learn again" && !x.cls.includes("btn--primary")));
  assert.match(html, /I know this one: WhatsApp message\./);
});

test("F6: chat words send the user to the site tab and the button here, never to the side panel", () => {
  assert.equal(handoffChatLine("web.whatsapp.com", "done"), "Do it in the WhatsApp tab, then press “done” here.");
  assert.equal(handoffChatLine(null, "signed in"), "Do it in the site tab, then press “signed in” here.");
  assert.doesNotMatch(handoffChatLine("mail.google.com", handoffWords("SUBMIT", "mail.google.com").button), /side panel|i did it, continue/i);
});

// M9 H5 (owner, 6 Dec: the panel said "Step 3 of about 10" while the run waited for him): what the run waits for.
import { waitingWhat } from "./waiting";

test("H5: a value, a gate in the site's words, press Send on a message site, else a step", () => {
  assert.equal(waitingWhat({ ask: true }), "a value");
  assert.equal(waitingWhat({ gate: "SUBMIT", site: "web.whatsapp.com" }), "press Send on WhatsApp");
  assert.equal(waitingWhat({ gate: "SUBMIT", site: "services.gst.gov.in" }), "submit on the GST portal");
  assert.equal(waitingWhat({ gate: "LOGIN", site: "web.whatsapp.com" }), "sign in to WhatsApp");
  assert.equal(waitingWhat({ gate: "OTP", site: "example.org" }), "enter the code on example.org");
  assert.equal(waitingWhat({ gate: "GSK" }), "finish the GSK visit step");
  assert.equal(waitingWhat({ gate: null, site: "web.whatsapp.com" }), "a step");
  assert.equal(waitingWhat({ gate: "OTHER", site: "web.whatsapp.com" }), "a step");
  assert.equal(waitingWhat({ review: true, site: "web.whatsapp.com" }), "check the fields");
  // a value ask wins over a gate kind (the order box answers it)
  assert.equal(waitingWhat({ ask: true, gate: "LOGIN" }), "a value");
});

// M10 I5: the chat line when the extension saw the gate finished and went on by itself.
test("I5 autoGoOnWords: one line per gate kind the extension may finish by itself", () => {
  assert.equal(autoGoOnWords("LOGIN"), "I see you're signed in. Going on.");
  assert.equal(autoGoOnWords("OTP"), "I see the code went through. Going on.");
  assert.equal(autoGoOnWords("CAPTCHA"), "I see the captcha is done. Going on.");
  assert.equal(autoGoOnWords("SUBMIT"), "Going on.");
});

test("CORE2-5 RN-5: a gate card shows \"Waiting for you: <what>\" on screen, not only in its data", () => {
  const data = { runId: ID, stepNo: 2, kind: "LOGIN", instructions: ["Waiting for you: sign in to WhatsApp.", "Your turn in the site tab: login."] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  assert.match(html, /Waiting for you: sign in to WhatsApp\./);
});

test("CORE2-5 A1: a setup wait (step 0) shows its whole reason and no \"do this step\" line", () => {
  const data = { runId: ID, stepNo: 0, kind: "OTHER", instructions: ["Waiting for you: fix this, then press the button here.", "your site rule for mail.example.com is stop,", "so FINORCH does not open it."] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  assert.match(html, /your site rule for mail\.example\.com is stop, so FINORCH does not open it\./);
  assert.doesNotMatch(html, /Do this step in/);
});

test("CORE2-5 RN-5: a step that needs repair shows \"needs repair: step n\" on screen", () => {
  const data = { runId: ID, stepNo: 3, kind: "OTHER", instructions: ["I could not do step 3. Do this one step yourself on the portal tab.", "needs repair: step 3.", "Then press the button here."] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  assert.match(html, /needs repair: step 3\./);
});

test("CORE2-5 phase 2: a run held for its tab offers [use this tab] instead of [go to tab]", () => {
  const data = { runId: ID, stepNo: 0, kind: "OTHER", instructions: ["the tab closed. This task works only in its own tab. Open the site in a tab, then press use this tab."], useTab: true };
  const node = REGISTRY.your_turn.versions[1]!.render(data, noop)!;
  const b = buttons(renderToStaticMarkup(node)).map((x) => x.text);
  assert.ok(b.includes("use this tab"), JSON.stringify(b));
  assert.ok(!b.includes("go to tab"));
});

test("D-rev21 (R2): a stuck step card never shows the resolver's detail line (page text can hold a value)", () => {
  const data = { runId: ID, stepNo: 3, kind: "OTHER", instructions: ["I could not do step 3. Do this one step yourself on the portal tab.", "needs repair: step 3. error after \"PAN\": ABCPE1234F is not valid", "Then press the button here."] };
  const html = renderToStaticMarkup(REGISTRY.your_turn.versions[1]!.render(data, noop)!);
  assert.match(html, /needs repair: step 3\./);
  assert.doesNotMatch(html, /ABCPE1234F/);
  assert.doesNotMatch(html, /error after/);
});

test("D-rev28: [run it] sends the order action the card carries (stored on the run it starts)", () => {
  const data = { markdown: "I know this one: play a song.", known: { subagentId: ID, name: "play a song", taskText: "play husn song", orderAction: "play" } };
  const card = REGISTRY.text.versions[1]!.data.safeParse(data);
  assert.ok(card.success, "the card keeps the router's action");
  const ok = zTemplateAction.safeParse({ type: "run_start", subagentId: ID, taskText: "play husn song", orderAction: "play" });
  assert.ok(ok.success);
  assert.equal(zTemplateAction.safeParse({ type: "run_start", subagentId: ID, orderAction: "dance" }).success, false, "only ROUTE_ACTIONS");
});
