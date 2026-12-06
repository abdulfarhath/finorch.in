/**
 * CORE2-5 A4: is a snapshot from `tab` one the run may use? `pin` = runs.tab_id (null: not pinned yet, so the first
 * snapshot pins it). Pure, so `pnpm test` runs it without the gateway's sockets.
 */
export const tabCheck = (pin: number | null, tab: number): "ok" | "wrong_tab" => (pin === null || pin === tab ? "ok" : "wrong_tab");
