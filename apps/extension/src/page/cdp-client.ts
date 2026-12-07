// CORE3-B1: the content script's side of trusted input. It asks the service worker (which owns chrome.debugger) to
// move / press / insert text / press Enter, AFTER every content-side check. Any failure is a reason, never a throw:
// the executor then falls back to its synthetic events (except `held`, which is a refusal, R1).
import type { CdpAsk, CdpReply } from "../cdp-input.ts";

export type CdpSender = (ask: CdpAsk) => Promise<CdpReply>;

const viaRuntime: CdpSender = async (ask) => {
  try {
    const r = (await chrome.runtime.sendMessage({ t: "cdp", ...ask })) as CdpReply | undefined;
    return r?.ok === true ? { ok: true } : r?.ok === false ? r : { ok: false, reason: "error" };
  } catch {
    return { ok: false, reason: "no_api" };
  }
};

let sender: CdpSender | undefined;
/** Tests install a fake sender; `undefined` = the real worker (when chrome.runtime exists). */
export const setCdpSender = (s: CdpSender | undefined): void => void (sender = s);

/** CDP coordinates are the top frame's viewport: an iframe act uses synthetic events. */
export const cdpAvailable = (): boolean => (sender !== undefined || (typeof chrome !== "undefined" && !!chrome.runtime?.sendMessage)) && window === window.top;

export async function cdpAsk(ask: CdpAsk): Promise<CdpReply> {
  if (!cdpAvailable()) return { ok: false, reason: window === window.top ? "no_api" : "frame" };
  return (sender ?? viaRuntime)(ask);
}
