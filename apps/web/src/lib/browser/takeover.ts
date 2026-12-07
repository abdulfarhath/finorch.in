/**
 * D-srv: [Take over] / [Give back] for a server-browser run. The ORDER is the rule:
 *  take over = the engine pauses the agent FIRST (the existing take_over hold), and only then the host lets the user's
 *              clicks and keys reach Chrome; if the pause fails, input stays off;
 *  give back = input goes off FIRST, then the engine resumes the agent.
 * So the user and the agent never act on the page at the same time.
 */
export interface TakeoverDeps {
  pauseAgent(): Promise<void>; // takeOverRun (lib/run-controls.ts): status -> paused, no `do` is sent
  resumeAgent(): Promise<void>; // resumeRun
  hostInput(on: boolean): Promise<boolean>;
}

export async function takeOver(d: TakeoverDeps, on: boolean): Promise<{ ok: boolean; error?: string }> {
  if (on) {
    try {
      await d.pauseAgent();
    } catch {
      return { ok: false, error: "The agent could not be paused, so you cannot take over now." };
    }
    if (!(await d.hostInput(true))) return { ok: false, error: "The browser is not available." };
    return { ok: true };
  }
  await d.hostInput(false).catch(() => false);
  try {
    await d.resumeAgent();
  } catch {
    return { ok: false, error: "The agent could not go on." };
  }
  return { ok: true };
}
