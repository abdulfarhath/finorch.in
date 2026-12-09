/**
 * D-integ-review1 (decided by cloud integrator, 9 Dec 2026): two government skills learned once in the app (R12 = fill), for the
 * benches of "a government run owes the owner's Submit" (api, workflows, listloop):
 *
 *   status   READ-ONLY: status.gov.in, type the ARN (`session.arn`), press Check status. Its result page shows a search form
 *            whose button is called "Submit" (never pressed): a run of it still owes nothing and ends done (H1, D-integ-review2 MED-1).
 *   return   FILING, saved WITHOUT its Submit step: returns2.gov.in, type the GSTIN (`session.gstin`), press Continue to review.
 *            While learning, the owner pressed the government Submit by hand (R4), so the saved skill stops at the review page
 *            that still shows Submit: its replay ends done on an unfiled government page and owes the owner's Submit.
 *
 * The explorer scripts are the bench's fake model, not product logic.
 */
import { rules, withUser, type Tx } from "@orchesh/db";
import { appDb } from "@/lib/db";
import { lastRun, savedSubagent } from "./flows";
import { tagOf, type ModelRequest } from "./model";
import { viewOf, type ExplorerView } from "./explorer-policy";
import type { World } from "./world";

export const STATUS_HOST = "status.gov.in";
export const RETURN_HOST = "returns2.gov.in";

/** Profile values the learning runs type (canary-like test values; the rows and API runs give their own). */
export const GOV_VALUES = {
  "session.arn": { value: "AA0712990001", label: "ARN" },
  "session.gstin": { value: "29ABCDE1234F1ZW", label: "GSTIN" },
} as const;

/** The status page's result. With `searchForm` (the site after learning) it also shows a search form whose button says "Submit". */
const statusResult = (searchForm: boolean) => `<h1>Application status</h1><p>Approved.</p>${searchForm
  ? `<form onsubmit="return false"><label>Track another <input aria-label="Another ARN" type="text"></label> <button id="again" type="submit">Submit</button></form>`
  : "<a href=/>Track another</a>"}`;
const statusForm = (searchForm: boolean) => `<h1>Track application status</h1>
<label>ARN <input aria-label="ARN" type="text"></label>
<button id="chk" onclick="window.__fixture.log('checked', {}); document.querySelector('main').innerHTML = ${JSON.stringify(statusResult(searchForm)).replace(/"/g, "&quot;")}">Check status</button>`;
/** The site's own session timeout (the bench presses the hidden #expire): its login page. */
const EXPIRED = `<h1>Session expired</h1><p>Your session timed out. Log in again.</p><label>User name <input aria-label="User name" type="text"></label><label>Password <input aria-label="Password" type="password"></label><button id="login">Login</button>`;
/** With `consent`: the site first shows a declaration with its own "Submit" (a gate the saved steps do not know); pressing it shows the form. */
const statusPage = (searchForm: boolean, consent: boolean) => `<!doctype html><html><head><title>Track</title></head><body><main>${consent
  ? `<h1>Declaration</h1><p>I agree to the terms of this portal.</p><button id="agree" onclick="window.__fixture.log('agreed', {}); document.querySelector('main').innerHTML = ${JSON.stringify(statusForm(searchForm)).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}">Submit</button>
<span id="expire" onclick="document.querySelector('main').innerHTML = ${JSON.stringify(EXPIRED).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></span>`
  : statusForm(searchForm)}</main></body></html>`;

/** D-integ-review2 (MED-1): after learning, the status site's result page also shows a "Submit" search form (never pressed). */
export const statusSite = { searchForm: false, consent: false };

const REVIEW = `<main><h1>Review your return</h1><p>Check the details.</p><button id="sub" onclick="window.__fixture.log('submitted', {}); document.body.innerHTML = '<main><h1>Return filed</h1><p>Receipt 42.</p><a href=/>Back to home</a></main>'">Submit</button></main>`;
const RETURN_PAGE = `<!doctype html><html><head><title>Return</title></head><body><main><h1>File return</h1>
<label>GSTIN <input aria-label="GSTIN" type="text"></label>
<button id="go" onclick="nxt()">Continue to review</button></main>
<script>function nxt() { document.body.innerHTML = ${JSON.stringify(REVIEW)}; }</script></body></html>`;

const statusScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: `https://${STATUS_HOST}/`, reason: "open the page" };
  const box = v.rows.find((r) => r.role === "textbox" && /arn/i.test(r.label ?? ""));
  const chk = v.rows.find((r) => r.role === "button" && /^check status$/i.test(r.label ?? ""));
  if (box && !v.done.some((d) => /arn/i.test(d))) return { op: "TYPE", target_id: box.id, value: "session.arn", reason: "type the arn" };
  if (chk && !v.done.some((d) => /check/i.test(d))) return { op: "CLICK", target_id: chk.id, reason: "press check status" };
  return { op: "DONE", reason: "status shown" };
};

const returnScript = (v: ExplorerView) => {
  if (v.noPage) return { op: "OPEN", url: `https://${RETURN_HOST}/`, reason: "open the page" };
  if (/Return filed/.test(v.rows.map((r) => r.label ?? "").join(" "))) return { op: "DONE", reason: "filed" };
  const box = v.rows.find((r) => r.role === "textbox" && /gstin/i.test(r.label ?? ""));
  const go = v.rows.find((r) => r.role === "button" && /continue to review/i.test(r.label ?? ""));
  const sub = v.rows.find((r) => r.role === "button" && /^submit$/i.test(r.label ?? ""));
  if (box && !v.done.some((d) => /gstin/i.test(d))) return { op: "TYPE", target_id: box.id, value: "session.gstin", reason: "type the gstin" };
  if (go) return { op: "CLICK", target_id: go.id, reason: "review" };
  if (sub) return { op: "CLICK", target_id: sub.id, reason: "submit" };
  return { op: "DONE", reason: "done" };
};

/** Sets ORCHESH_GOV_AUTOMATION for `fn` (R12), then puts the old value back. */
export async function withGov<T>(mode: "off" | "fill", fn: () => Promise<T>): Promise<T> {
  const old = process.env.ORCHESH_GOV_AUTOMATION;
  process.env.ORCHESH_GOV_AUTOMATION = mode;
  try { return await fn(); } finally { if (old === undefined) delete process.env.ORCHESH_GOV_AUTOMATION; else process.env.ORCHESH_GOV_AUTOMATION = old; }
}

/** Serves both portals and allows them (the owner's site rules). Call once per world. */
export async function serveGov(w: World): Promise<void> {
  statusSite.searchForm = false;
  statusSite.consent = false;
  w.browser.serve(STATUS_HOST, () => ({ html: statusPage(statusSite.searchForm, statusSite.consent) }));
  w.browser.serve(RETURN_HOST, () => ({ html: RETURN_PAGE }));
  for (const domain of [STATUS_HOST, RETURN_HOST]) {
    await w.db.owner.insert(rules).values({ userId: w.user.id, domain, action: "*", verdict: "allow", approvedBy: w.user.id, approvedAt: new Date() });
  }
}

/** Learns one of the two skills in the app (R12 = fill) and saves it. Needs `GOV_VALUES` as the world's values. Returns its id. */
export async function learnGov(w: World, which: "status" | "return"): Promise<string> {
  const host = which === "status" ? STATUS_HOST : RETURN_HOST;
  const task = which === "status" ? `check the application status on ${host}` : `file the return on ${host}`;
  statusSite.searchForm = false;
  w.model.use({ explore_act: (req) => (which === "status" ? statusScript : returnScript)(viewOf(req)) });
  return withGov("fill", async () => {
    await w.human.say(task);
    await w.human.action({ type: "teach_start", mode: "training", taskText: task, startUrl: `https://${host}/` });
    await w.idle();
    if (which === "return") {
      // The government Submit is the owner's even while learning: the owner presses it by hand and continues.
      let r = await lastRun(w);
      if (r?.status === "ready_to_submit") {
        await w.human.say("yes"); // the field review before a Submit: the values are right
        await w.idle();
        r = await lastRun(w);
      }
      if (r?.status !== "waiting_human") throw new Error(`bench: learning the return did not stop at the owner's Submit (${r?.status})`);
      await w.human.pressInPage("#sub");
      await w.human.pressContinue();
      await w.idle();
    }
    await w.human.save(which === "status" ? "check a status" : "prepare the return");
    const id = (await savedSubagent(w)).id;
    statusSite.searchForm = true; // the site now: its result page also shows a "Submit" search form
    return id;
  });
}

/** The bench's fake router for a list order over a sheet: the skill of `host` from <skills>, and the first stored sheet. */
export const govRoute = (host: string) => (req: ModelRequest) => {
  const id = new RegExp(`^- id=(\\S+) .*sites: ${host.replace(/\./g, "\\.")}`, "m").exec(tagOf(req.text, "skills"))?.[1];
  return { skill_id: id ?? "none", site: host, order_action: "fill_form", skill_action: "fill_form", fit: "same", each_row: "s1" };
};

/** The number of real government Submits pressed on the page so far (code must never add one). */
export const govSubmits = (w: World) => w.browser.events.filter((e) => e.kind === "submitted").length;

/** Runs `fn` as the owner (RLS). */
export const asOwner = <T>(w: World, fn: (tx: Tx) => Promise<T>) => w.as(() => withUser(appDb(), w.user.id, fn));
