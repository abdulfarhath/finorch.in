/// <reference lib="dom" />
// The chat buttons as the harness sees them (run.ts sends BUTTON_WORDS into the app tab as source text, so it must stay
// self-contained: no imports, no helpers outside it). Read only: it never clicks.
import type { ButtonPlace, CardButton } from "./policy.ts";

/**
 * The words of a chat button, the card it sits in, and where it sits. Panel spec (15 Dec 2026): a reply chip (`.tpl-chips`),
 * a 👍 / 👎 (`.msg-react`), the draft card (`.tpl-draft`) and the approval card (`.tpl-gate`) are told apart, so policy.ts
 * mayPress refuses the first three outright and holds the approval card's button to the usual rules.
 */
export const BUTTON_WORDS = (el: Element): CardButton => {
  const card = el.closest("article, li, section, form, .card, .well") ?? el.parentElement;
  const place = el.closest(".msg-react") ? "reaction" : el.closest(".tpl-chips, .tpl-chip") ? "chip"
    : el.closest(".tpl-draft") ? "draft" : el.closest(".tpl-gate") ? "approval" : "card";
  return { label: (el.textContent ?? "").trim(), cardText: (card?.textContent ?? "").trim().slice(0, 600), place: place as ButtonPlace };
};
