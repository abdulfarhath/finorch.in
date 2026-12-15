// D-stop: the fixed stop list (lib/stop-policy.ts). Every branch: always-stop kinds, payment hosts, gov / bank stop sites with the
// toggle and the order's own verb, ordinary hosts, unknown hosts, and the order verb matcher.
import assert from "node:assert/strict";
import { test } from "node:test";
import { alwaysStops, isBankHost, mustStop, orderNamesFinal, stopSite } from "./stop-policy";

const ON = { stopFinal: true, ordered: false };
const OFF = { stopFinal: false, ordered: false };
const ORDERED = { stopFinal: true, ordered: true };
const WA = { page: "web.whatsapp.com" };
const GST = { page: "services.gst.gov.in" };
const BANK = { page: "netbanking.hdfcbank.com" };

test("isBankHost: Indian and global net banking by suffix on a label boundary, and a net-banking host word", () => {
  for (const h of ["netbanking.hdfcbank.com", "infinity.icicibank.com", "retail.onlinesbi.sbi", "www.axisbank.com", "secure.chase.com", "online.citibank.co.in", "netbanking.somebank.co.in", "corp-ibanking.unknown.com", "hdfcbank.com:443"]) {
    assert.equal(isBankHost(h), true, h);
  }
  for (const h of ["hdfcbank.com.evil.io", "myhdfcbank.com", "web.whatsapp.com", "services.gst.gov.in", "banking-news.example.com", "", "bad host!"]) {
    assert.equal(isBankHost(h), false, h);
  }
});

test("stopSite: gov, bank, payment and unknown / unclean hosts are stop sites; an ordinary page is not", () => {
  assert.equal(stopSite(GST), true);
  assert.equal(stopSite(BANK), true);
  assert.equal(stopSite({ page: "checkout.razorpay.com" }), true);
  assert.equal(stopSite({ page: undefined, more: ["web.whatsapp.com"] }), true, "no live page host: fail closed");
  assert.equal(stopSite({ page: "" }), true);
  assert.equal(stopSite({ page: "bad host!" }), true);
  assert.equal(stopSite({ page: "web.whatsapp.com", more: ["reg.gov.in"] }), true, "a gov domain of the run counts");
  assert.equal(stopSite({ page: "web.whatsapp.com", more: ["localhost:3100", null, ""] }), false);
  assert.equal(stopSite(WA), false);
});

test("FINORCH_STOP_HOSTS only adds stop sites (suffix on a label boundary); unset = none", () => {
  const was = process.env.FINORCH_STOP_HOSTS;
  try {
    process.env.FINORCH_STOP_HOSTS = "whatsapp.test, portal.test ,bad host!";
    assert.equal(stopSite({ page: "whatsapp.test" }), true);
    assert.equal(stopSite({ page: "a.portal.test" }), true);
    assert.equal(stopSite({ page: "notportal.test" }), false);
    assert.equal(mustStop("SUBMIT", { page: "whatsapp.test" }, ON), true);
    delete process.env.FINORCH_STOP_HOSTS;
    assert.equal(stopSite({ page: "whatsapp.test" }), false);
  } finally {
    if (was === undefined) delete process.env.FINORCH_STOP_HOSTS; else process.env.FINORCH_STOP_HOSTS = was;
  }
});

test("mustStop: a gov SUBMIT pauses with the toggle on; the toggle off or an order that names the act lifts it", () => {
  assert.equal(mustStop("SUBMIT", GST, ON), true);
  assert.equal(mustStop("SUBMIT", GST, OFF), false);
  assert.equal(mustStop("SUBMIT", GST, ORDERED), false);
  assert.equal(mustStop("SUBMIT", BANK, ON), true, "a bank SUBMIT pauses too");
  assert.equal(mustStop("SUBMIT", BANK, ORDERED), false);
});

// Panel spec 4 (owner, 15 Dec 2026) replaces D-stop's "a WhatsApp Send never pauses": a message to another person always waits for
// the draft card's own Send (toggle off and order words too), so the agent never sends it.
test("mustStop: a Send on a mail or chat app always stops for the draft card, toggle on or off, ordered or not", () => {
  assert.equal(mustStop("SUBMIT", WA, ON), true);
  assert.equal(mustStop("SUBMIT", WA, OFF), true);
  assert.equal(mustStop("SUBMIT", WA, ORDERED), true);
  assert.equal(mustStop("SUBMIT", { page: "mail.google.com", more: ["localhost:3100"] }, ON), true);
  assert.equal(mustStop("SUBMIT", { page: "shop.example.com" }, ON), false, "an ordinary site's Submit is still pressed by code");
});

test("mustStop: PAYMENT, DSC and EVC pause on every site, even with the toggle off and \"pay it\" ordered", () => {
  for (const kind of ["PAYMENT", "DSC", "EVC"]) {
    for (const hosts of [WA, GST, BANK, { page: "shop.example.com" }]) {
      for (const o of [ON, OFF, ORDERED, { stopFinal: false, ordered: true }]) assert.equal(mustStop(kind, hosts, o), true, `${kind} ${hosts.page}`);
    }
    assert.equal(alwaysStops(kind, WA), true);
  }
  assert.equal(orderNamesFinal("pay it"), false, "\"pay\" is not the submit act");
});

test("mustStop: a SUBMIT on a payment host always pauses (the toggle and the order never lift it)", () => {
  const pay = { page: "checkout.razorpay.com" };
  assert.equal(mustStop("SUBMIT", pay, { stopFinal: false, ordered: true }), true);
  assert.equal(mustStop("SUBMIT", { page: "shop.example.com", more: ["pay.example.com"] }, OFF), true);
  assert.equal(alwaysStops("SUBMIT", pay), true);
  assert.equal(alwaysStops("SUBMIT", WA), false);
});

test("mustStop: an unknown live host is a stop site (fail closed), liftable like a gov one", () => {
  assert.equal(mustStop("SUBMIT", { page: null, more: ["web.whatsapp.com"] }, ON), true);
  assert.equal(mustStop("SUBMIT", { page: null }, OFF), false);
});

test("mustStop: human gates and an empty kind always stop", () => {
  for (const kind of ["CAPTCHA", "OTP", "AADHAAR", "GSK", "LOGIN", undefined, null, ""]) assert.equal(mustStop(kind, WA, OFF), true, String(kind));
});

test("orderNamesFinal: the order's own verb names the submit / send act", () => {
  for (const o of ["submit it", "Submit it.", "file it", "file it now", "click send", "click on send", "press the submit button", "please submit",
    "fill the form and submit it", "fill the GST form, then submit", "hit send", "final submit", "upload the file and submit", "send it",
    "yes, submit it", "fill GSTR-3B and submit it on the gst portal", "go ahead and click submit"]) {
    assert.equal(orderNamesFinal(o), true, o);
  }
});

test("orderNamesFinal: words inside a message body, quotes and negations never count", () => {
  for (const o of ["tell ravi to submit it", "message chinnu saying submit it", "message ravi saying hi and submit it", "whatsapp amma \"submit it\"",
    "text ravi: file it today", "fill the form but do not submit", "fill everything, don't submit", "fill the form without submitting",
    "check everything before you submit", "ask me before you send", "pay it", "fill the GST form", "open the file manager", "", null, undefined,
    "remind ravi to file the return", "message the team that says send it",
    // A task named by its verb is not the act: on a government portal the stop at the filing button holds for these.
    "file the return on reg.gov.in", "file GSTR-3B for March", "Submit the return", "e-file the ITR", "send hi to chinnu on whatsapp", "submit gstr-1 for abc traders"]) {
    assert.equal(orderNamesFinal(o), false, String(o));
  }
});

test("orderNamesFinal (D-stop5): Hindi / Hinglish words for the act count too", () => {
  for (const o of ["submit karo", "submit kar do", "form bhar ke submit karo", "form bharo aur submit karo", "sab bhar ke submit kar do",
    "bhej do", "haan bhej do", "ise bhej do", "send karo", "haan submit karo", "submit button dabao", "submit pe click karo",
    "file kar do", "reg.gov.in pe form bhar ke submit karo", "details daal ke submit karna", "return bharo phir submit kar do",
    "abhi submit karo", "theek hai, submit kar do", "submit karo gst portal pe", "ji bhejo"]) {
    assert.equal(orderNamesFinal(o), true, o);
  }
});

test("orderNamesFinal (D-stop5): a Hinglish negation, a message body or a task named by its verb never counts", () => {
  for (const o of ["submit mat karo", "form bharo, submit mat karo", "abhi mat bhejo", "submit nahi karna", "bina submit kiye form bharo",
    "pehle mujhse pucho phir submit karo", "ravi ko bolo ki submit kar de", "ravi ko bolo submit kar de", "asha ko hi bhejo demoqa pe",
    "chinnu ko hi bhejo", "return file karo", "gstr-3b file karo", "form bhar do"]) {
    assert.equal(orderNamesFinal(o), false, o);
  }
});
