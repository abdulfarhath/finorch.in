/**
 * M12 J3 / J4 (D-cc2, D-cc1): the chat cards of the approve gate and the login fill. Code-built text cards: the words
 * and the buttons come from code (T6), never from the AI. Labels are interface text of the page (a button's own
 * words); no card ever holds a value or a secret. Pure: unit-tested in hands-cards.test.ts.
 */
import type { TemplateCardValue } from "../../components/templates/parse";
import { handoffWords, siteName } from "../../components/templates/handoff"; // relative: node:test has no "@/" alias
import { GOV_SUBMIT_TERMS, LOGIN_PRESS_TERMS } from "@orchesh/shared";

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** The words on the button the user approves: its label, or "the submit button" for a control known by its key only. */
export const controlWords = (t: { label?: string }) => clip((t.label ?? "").replace(/\s+/g, " ").trim(), 40) || "the submit button";

/** J3: "Click Submit on <site>?" [Yes] [No, do this instead]. Yes / No are `approve_click` / `reject_click`. */
export function approveCard(
  runId: string, gateId: string, target: { label?: string }, site: string | null | undefined,
  /** EXT / D-cc2 (7 Dec): the first Send of a declared loop asks once for all `count` sends (labels only, never values). */
  loop?: { count: number; message?: string; contact?: string },
): TemplateCardValue {
  if (loop && loop.count > 1) {
    const what = [loop.message ? `**${clip(loop.message, 40)}**` : "the message", loop.contact ? `to **${clip(loop.contact, 40)}**` : ""].filter(Boolean).join(" ");
    return {
      t: "text", v: 1,
      data: {
        markdown: `Send ${what}, ${loop.count} times?`,
        buttons: [
          // [Yes, N]: approve_click with cover: true; the count is the run's own (approveCheck {cover}).
          { label: `Yes, ${loop.count}`, action: { type: "approve_click", runId, gateId, cover: true } },
          { label: "one at a time", action: { type: "approve_click", runId, gateId } },
          { label: "No", action: { type: "reject_click", runId, gateId } },
        ],
      },
    };
  }
  return {
    t: "text", v: 1,
    data: {
      markdown: `Click **${controlWords(target)}** on ${siteName(site)}?`,
      buttons: [
        { label: "Yes", action: { type: "approve_click", runId, gateId } },
        { label: "No, do this instead", action: { type: "reject_click", runId, gateId } },
      ],
    },
  };
}

/** J3: the approved click was not made: the page changed (or the control left it). */
export const reaskWords = (target: { label?: string }) =>
  `The page changed, so I did not click ${controlWords(target)}. I look again and ask once more.`;

/** D-stop5: code's own press (the stop list: no card) was not made: the page changed. Nothing is asked: the run looks again. */
export const lookAgainWords = (target: { label?: string }) =>
  `The page changed, so I did not click ${controlWords(target)} yet. I look at the page again.`;

/** J3: the approved click was made (said once the page after it was checked). */
export const clickedWords = (target: { label?: string }) => `I clicked ${controlWords(target)}.`;

/** J3: "No, do this instead" taken. */
export const declinedWords = (steered: boolean) =>
  steered ? "OK, I did not click it. I'll do this instead." : "OK, I did not click it. Tell me what to do instead.";

/** J4: the login form is filled (user name by the AI from a value name, password by code from the vault). */
export function filledLoginCard(runId: string, site: string | null | undefined, captcha: boolean): TemplateCardValue {
  const button = handoffWords("LOGIN", site).button;
  const what = captcha ? "Type the captcha and press Login" : `Press Login on ${siteName(site)}`;
  return {
    t: "text", v: 1,
    data: { markdown: `I filled your login. ${what}, then press **${button}**.`, buttons: [{ label: button, action: { type: "continue", runId } }] },
  };
}

/** D-stop (login by code): code filled the saved login and pressed Login itself (no button: the run goes on). */
export function pressedLoginCard(site: string | null | undefined): TemplateCardValue {
  return { t: "text", v: 1, data: { markdown: LOGIN_PRESS_TERMS.pressed(siteName(site)) } };
}

/** J4: the missing_data label of a site's password (the card shows a masked input and "save for next time"). */
export const passwordLabel = (site: string | null | undefined) => clip(`Password for ${siteName(site)}`, 120);

/** D-integ-review2 (closes SHORTCUTS 378): the owner's way out of an ended government run that still owes the Submit. Code-built. */
export function ownerSubmitCard(runId: string, name: string): TemplateCardValue {
  return {
    t: "text", v: 1,
    data: {
      markdown: `${GOV_SUBMIT_TERMS.card(clip(name.replace(/[*_`[\]]/g, ""), 60))}\n\n${GOV_SUBMIT_TERMS.ask}`,
      buttons: [
        { label: GOV_SUBMIT_TERMS.submitted, action: { type: "owner_submit", runId, submitted: true } },
        { label: GOV_SUBMIT_TERMS.nothing, action: { type: "owner_submit", runId, submitted: false } },
      ],
    },
  };
}
