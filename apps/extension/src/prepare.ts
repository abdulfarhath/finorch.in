// B5.7 Prepare + check (docs/01 §5, R11): the extension never types. The side panel shows the run's field sheet
// (labels and bind names only), copies one value per click to the clipboard, and ticks each field from the
// filled/empty/error states of the last snapshot. Values are fetched one at a time and never stored.
import { authFetch } from "./device.ts";
import { type Sheet, type SheetState, zSheet, zSheetCopy, zSheetCopyRequest, zSheetState } from "./messages.ts";

/** chrome.storage.session key: `{ [bind]: FieldState }`. The worker sets it after each snapshot of a prepare_check run and removes it when the run ends. */
export const SHEET_STATE_KEY = "sheetState";

/** Clear the clipboard this long after a copy. */
const CLEAR_MS = 60_000;

const runPath = (runId: string) => `/api/extension/runs/${encodeURIComponent(runId)}/sheet`;

/** The run's field sheet (no values), or null when not paired, on any failure or a bad body. */
export async function fetchSheet(runId: string): Promise<Sheet | null> {
  const res = await authFetch(runPath(runId));
  if (!res?.ok) return null;
  const body = zSheet.safeParse(await res.json().catch(() => null));
  return body.success ? body.data : null;
}

export async function getSheetState(): Promise<SheetState> {
  const parsed = zSheetState.safeParse((await chrome.storage.session.get(SHEET_STATE_KEY))[SHEET_STATE_KEY]);
  return parsed.success ? parsed.data : {};
}

let clearTimer: ReturnType<typeof setTimeout> | undefined;
let clearPending = false;

// shortcut: the clipboard is cleared without checking it still holds our value (readText needs the `clipboardRead` permission, which warns users), and only while the side panel has focus (else on its next focus); a newer Copy restarts the timer — upgrade: clear from an offscreen document (reason CLIPBOARD) in the worker and compare a hash of the copied value
async function clearClipboard(): Promise<void> {
  clearPending = true;
  if (!document.hasFocus()) return;
  try {
    await navigator.clipboard.writeText("");
    clearPending = false;
  } catch {
    // not focused after all: the next focus retries
  }
}
// The service worker imports this module too (fetchSheet, SHEET_STATE_KEY) and has no window.
if (typeof window !== "undefined")
  window.addEventListener("focus", () => {
    if (clearPending) void clearClipboard();
  });

/**
 * Fetch one value (the server audits each copy) and write it to the clipboard. Call straight from the click
 * handler: the click gives the panel focus and user activation, which `writeText` needs.
 */
// shortcut: a JS string cannot be zeroed; the value is only unreferenced after the write and waits for GC — upgrade: read the body as bytes and zero the buffer after writing a ClipboardItem
export async function copyValue(runId: string, bind: string): Promise<boolean> {
  const res = await authFetch(`${runPath(runId)}/copy`, "POST", {
    body: JSON.stringify(zSheetCopyRequest.parse({ bind })),
    headers: { "content-type": "application/json" },
  });
  if (!res?.ok) return false;
  const body = zSheetCopy.safeParse(await res.json().catch(() => null));
  if (!body.success) return false;
  try {
    await navigator.clipboard.writeText(body.data.value);
  } catch {
    return false;
  }
  clearTimeout(clearTimer);
  clearPending = false;
  clearTimer = setTimeout(() => void clearClipboard(), CLEAR_MS);
  return true;
}
