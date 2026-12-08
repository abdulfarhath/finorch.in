/** D-srv: the one-device rule. A run is driven by ONE device: the user's own extension or the FINORCH browser, never both. */
export function startRefusal(o: { hasSocket: boolean; isServerRun: boolean }): string | null {
  if (o.isServerRun) return "This run is already in the FINORCH browser.";
  if (o.hasSocket) return "This run is already open in your own Chrome. Stop it there first.";
  return null;
}
