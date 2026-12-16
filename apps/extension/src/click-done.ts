/**
 * D-rev24 (2): after the approved click (M12 J3, D-cc2) both frames are durable: `approved` ok, then the `continue`
 * marked `after_click` (the click's own continue, never a panel press). A dropped socket between them no longer
 * leaves the run stalled after Send was clicked (the outbox sends both on the next open, in order).
 */
import type { OutFrame, SiteDialog } from "@orchesh/shared";

export type ClickDeps = {
  /** D-dialog1: the site boxes the approved press opened (FINORCH pressed OK, or a prompt left for the user). */
  dialogs?: SiteDialog[];
  sendDurable(runId: string, frame: OutFrame): Promise<void>;
  /** Drop the local gate (the receipt moment arms) before the continue leaves. */
  gateDone(runId: string): Promise<void>;
};

export async function clickDone(runId: string, d: ClickDeps): Promise<void> {
  await d.sendDurable(runId, { t: "approved", ok: true, ...(d.dialogs?.length ? { dialogs: d.dialogs } : {}) });
  await d.gateDone(runId);
  await d.sendDurable(runId, { t: "continue", after_click: true });
}
