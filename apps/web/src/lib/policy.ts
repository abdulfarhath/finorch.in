import type { Tx } from "@orchesh/db";

// shortcut: stub until lane/free lands (the real lib/policy.ts is published by that lane and replaces this file) — upgrade: read the user's Free mode switch
let freeOverride: boolean | null = null;
export async function freeMode(_tx: Tx, _userId: string): Promise<boolean> { return freeOverride ?? false; }
/**
 * Tests: force free mode on / off (null = the stub's default, off). A hook for the quality gate rows; lane/free's real
 * policy.ts can adopt the same name (or the rows switch to its per-user setting), nothing else in the stub changes.
 */
export const setFreeModeForTest = (v: boolean | null): void => { freeOverride = v; };

/**
 * Quality first (owner decision 8 Dec 2026): the one switch for the quality layer: the model map (lib/ai/models.ts),
 * plan / check calls, the full page table, a confirm before each replay act, the repair upgrade and masked
 * screenshots. Default ON. Env QUALITY_FIRST=0 (or off / false / no) turns it OFF: then every path is exactly today's.
 * Read at each call, so a test can flip it. It never touches free mode, a gate, a Pay / gov rule (D-cc2, R4, R12).
 */
let qualityOverride: boolean | null = null;
export const qualityFirst = (): boolean => qualityOverride ?? !/^(0|off|false|no)$/i.test((process.env.QUALITY_FIRST ?? "").trim());
/** Tests: force the switch (null = follow the env again). */
export const setQualityFirst = (v: boolean | null): void => { qualityOverride = v; };
