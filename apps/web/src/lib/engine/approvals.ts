/**
 * D-rev22 (1): the SUBMIT / SEND step the extension clicked on [Yes] (`approved` ok, M12 J3), per replay run. loop.ts
 * confirms such a step only with this or a send seen on the page: a closed gate alone (Continue, a redo) never means it
 * was sent. In memory only: after a restart the step is asked again (the safe side). Its own module, so replay-redo.ts
 * can cancel it without loading the loop.
 */
const approved = new Map<string, string>();

export const markApproved = (runId: string, stepId: string): void => void approved.set(runId, stepId);
export const wasApproved = (runId: string, stepId: string): boolean => approved.get(runId) === stepId;
/** A redo (or the step's confirm) ends the approval: no earlier [Yes] counts for the step's next try. */
export const forgetApproval = (runId: string): void => void approved.delete(runId);
