// D-pop7b (live run 7, weather-hyderabad): "A pop-up blocks the page. Close it in the weather.com tab, then I go on." An
// ordinary pop-up is closed by code with its most private choice; a login / payment / captcha / bot-check one stays the user's.
// Page shapes through the real page reader (jsdom -> fromDom -> snapshot), markup trimmed from the live sites' banners.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fromDom, snapshot, type DomLike } from "@orchesh/snapshot";
import { choiceKind, pickPopupClose, POPUP_STEP } from "./popup";

const { JSDOM } = createRequire(new URL("../../../package.json", import.meta.url))("jsdom") as {
  JSDOM: new (html: string) => { window: { document: { body: unknown } } };
};
const page = (html: string) => snapshot(fromDom(new JSDOM(`<!doctype html><body>${html}</body>`).window.document.body as DomLike), { url: "https://site.test/x" }).snapshot;
const pressed = (html: string, mode: "consent" | "asked") => {
  const p = pickPopupClose(page(html), mode);
  return p.do === "press" ? p.el.label : p.do;
};

const FORECAST = `<main><h1>Hyderabad Daily Forecast</h1><a href="/today">Today</a><a href="/10day">10 Day</a><button>Settings</button><button>Sign in</button></main>`;
// OneTrust (the banner most news / weather sites use): a fixed region, not an aria dialog; the paragraph is not kept by the reader.
const ONETRUST = `<div id="onetrust-banner-sdk" role="region" aria-label="Cookie banner"><h2 id="onetrust-policy-title">We Care About Your Privacy</h2>
<div id="onetrust-policy-text">We and our partners use cookies to store and access personal data on your device.</div>
<div id="onetrust-button-group"><button id="onetrust-pc-btn-handler">Manage Preferences</button><button id="onetrust-reject-all-handler">Reject All</button>
<button id="onetrust-accept-btn-handler">Accept All Cookies</button></div></div>`;
// weather.com's sticky video (live run 7 screenshots): a floating player with an icon close button, no dialog.
const STICKY_VIDEO = `<div class="StickyVideo"><button class="StickyVideo--close" aria-label="Close video player"><svg></svg></button><video></video></div>`;

test("D-pop7b: a OneTrust banner is closed with Reject All, on any page, never Accept", () => {
  assert.equal(pressed(FORECAST + ONETRUST, "consent"), "Reject All");
  assert.equal(pressed(FORECAST + ONETRUST, "asked"), "Reject All");
});

test("D-pop7b: a banner that offers only Accept is never accepted; Necessary only wins over Accept all", () => {
  const acceptOnly = `<div class="cc-window"><h3>This website uses cookies</h3><button>Cookie settings</button><button>Accept all cookies</button></div>`;
  assert.equal(pressed(FORECAST + acceptOnly, "consent"), "none");
  assert.equal(pressed(FORECAST + acceptOnly, "asked"), "none");
  const quantcast = `<div role="dialog" aria-modal="true"><h2>We value your privacy</h2><button>More options</button><button>Accept all</button><button>Accept necessary only</button></div>`;
  assert.equal(pressed(FORECAST + quantcast, "consent"), "Accept necessary only");
  const gotIt = `<div role="dialog"><h2>Cookies on this site</h2><button>Got it</button></div>`;
  assert.equal(pressed(FORECAST + gotIt, "asked"), "none", "an OK on a cookie banner means accept");
});

test("D-pop7b: the weather.com sticky video is closed when the run is stuck on it, never on its own", () => {
  assert.equal(pressed(FORECAST + STICKY_VIDEO, "asked"), "Close video player");
  assert.equal(pressed(FORECAST + STICKY_VIDEO, "consent"), "none", "no consent words: nothing pressed unasked");
});

test("D-pop7b: a newsletter / app / sign-in nag dialog is closed with Close / Not now, never Subscribe or Sign in", () => {
  const newsletter = `<div role="dialog" aria-modal="true"><h2>Get our newsletter</h2><input type="email" aria-label="Email address"><button>Subscribe</button><button aria-label="Close"><svg></svg></button></div>`;
  assert.equal(pressed(FORECAST + newsletter, "asked"), "Close");
  assert.equal(pressed(FORECAST + newsletter, "consent"), "none", "not a consent banner: only when asked");
  const nag = `<div role="dialog"><h2>Sign in for a better experience</h2><button>Sign in</button><button>Not now</button></div>`;
  assert.equal(pressed(FORECAST + nag, "asked"), "Not now");
  const app = `<div role="dialog"><h2>Shopping is better on the app</h2><button>Open app</button><button>Continue in browser</button></div>`;
  assert.equal(pressed(FORECAST + app, "asked"), "Continue in browser");
  const info = `<div role="alertdialog"><h2>Prices updated</h2><button>OK</button></div>`;
  assert.equal(pressed(FORECAST + info, "asked"), "OK");
});

test("D-pop7b: a login, captcha, bot-check or payment pop-up stays the user's", () => {
  const login = `<div role="dialog" aria-modal="true"><h2>Sign in</h2><input type="email" aria-label="Email"><input type="password" aria-label="Password"><button>Sign in</button><button aria-label="Close">×</button></div>`;
  assert.equal(pressed(FORECAST + login, "asked"), "user");
  const captcha = `<div role="dialog"><h2>Verify you are human</h2><button>I'm not a robot</button><button aria-label="Close">×</button></div>`;
  assert.equal(pressed(FORECAST + captcha, "asked"), "user");
  const pay = `<div role="dialog"><h2>Payment details</h2><input aria-label="Card number"><button>Pay now</button><button aria-label="Close">×</button></div>`;
  assert.equal(pressed(FORECAST + pay, "asked"), "user");
});

test("D-pop7b: no wrong press: a social link named X, an invite's Decline, two plain Close buttons", () => {
  const footer = `<footer><a href="https://x.com/site">X</a><a href="/privacy">Privacy</a></footer>`;
  assert.equal(pressed(FORECAST + footer, "asked"), "none");
  const invite = `<main><h1>Invite</h1><button>Accept</button><button>Decline</button></main>`;
  assert.equal(pressed(invite, "asked"), "none", "a Decline outside a dialog or a consent banner is no pop-up choice");
  const panels = `<aside><button>Close</button></aside><aside><button>Close</button></aside>`;
  assert.equal(pressed(FORECAST + panels, "asked"), "none", "two plain Close buttons: ambiguous");
});

test("D-pop7b: choice words and the pop-up step words", () => {
  for (const l of ["Reject all", "Decline all cookies", "Necessary only", "Only essential cookies", "Use necessary cookies only", "Continue without accepting"]) assert.equal(choiceKind(l, true), "reject", l);
  for (const l of ["Close", "×", "No thanks", "Not now", "Maybe later", "Skip", "Close ad"]) assert.equal(choiceKind(l, false), "close", l);
  for (const l of ["Accept all", "Allow cookies", "I agree", "Subscribe", "Sign in", "Sign up now", "Yes, continue", "Get the app"]) assert.equal(choiceKind(l, true), undefined, l);
  for (const s of ["close pop-up", "close the popup", "dismiss cookie banner", "close the ad", "accept cookies"]) assert.ok(POPUP_STEP.test(s), s);
  for (const s of ["read the temperature", "open the article", "press submit"]) assert.ok(!POPUP_STEP.test(s), s);
});
