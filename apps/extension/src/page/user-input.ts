// D-rev11 (R4): the user's own input in the run tab, for auto-continue at a LOGIN / OTP / CAPTCHA gate
// (auto-continue.ts). The content script listens in its isolated world; a page script cannot fake `isTrusted`, so
// only real keys, pointer presses, typing and submits count. The message says WHAT kind of input happened, never a
// key, a target or a value ("secret" only says a secret field now holds some text).
import type { UserInput } from "../auto-continue.ts";

/** The parts of an input / textarea the check reads. Structural, so a test needs no DOM. */
export interface FieldLike {
  tagName?: string;
  value?: string;
  getAttribute?(name: string): string | null;
}
export interface InputEventLike {
  type: string;
  isTrusted: boolean;
  target: FieldLike | EventTarget | null;
}

/** The same words as the snapshot's secret flag (@orchesh/snapshot core.ts), plus the captcha / OTP labels of gates.ts. */
const SECRET = /password|passcode|otp|one-time|captcha|security code|verification code/i;
const SECRET_ATTRS = ["type", "autocomplete", "name", "id", "aria-label", "placeholder"] as const;

/** A password / OTP / captcha input by its own markup. */
export function isSecretField(t: FieldLike | EventTarget | null | undefined): boolean {
  const f = t as FieldLike | null | undefined;
  if (!f || (f.tagName ?? "").toUpperCase() !== "INPUT" || typeof f.getAttribute !== "function") return false;
  return SECRET.test(SECRET_ATTRS.map((a) => f.getAttribute!(a) ?? "").join(" "));
}

/** The signal of one DOM event, or undefined when it is not the user's or says nothing. */
export function userInputOf(e: InputEventLike): UserInput | undefined {
  if (!e.isTrusted) return undefined;
  if (e.type === "submit") return "submit";
  if (e.type === "keydown" || e.type === "pointerdown") return "press";
  if (e.type === "input") return isSecretField(e.target) && ((e.target as FieldLike).value ?? "").length > 0 ? "secret" : undefined;
  return undefined;
}

/** Same press / secret signal at most once per this many ms (a typed password is many key events). */
const SAME_MS = 1000;

/** Content script: report the user's input to the worker (background.ts ignores it unless a gate watch runs on this tab). */
export function watchUserInput(): void {
  const last: Partial<Record<UserInput, number>> = {};
  const on = (e: Event) => {
    const what = userInputOf(e);
    if (!what) return;
    const now = Date.now();
    if (what !== "submit" && now - (last[what] ?? 0) < SAME_MS) return;
    last[what] = now;
    chrome.runtime.sendMessage({ t: "user_input", what }).catch(() => undefined);
  };
  for (const type of ["keydown", "pointerdown", "submit", "input"]) addEventListener(type, on, { capture: true, passive: true });
}
