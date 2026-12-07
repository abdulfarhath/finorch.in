// A4: the local end of a run (the stop button, a run that is over). Its own module so the bench can drive it with an
// in-memory chrome.storage.session; background.ts adds the page-side cleanup around it.
import { endRunSession } from "./device.ts";
import { stop } from "./socket.ts";

/** storage.session key of the stuck-step recording (background.ts). */
export const STUCK_STEP_KEY = "stuckStep";

/** Close the socket, forget the run and the stuck step, and start the idle clock now (a long run never logs the owner out). */
export async function forgetRunLocally(): Promise<void> {
  stop();
  await endRunSession([STUCK_STEP_KEY]);
}
