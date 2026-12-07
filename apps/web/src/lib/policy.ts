import type { Tx } from "@orchesh/db";

// shortcut: stub until lane/free lands (the real lib/policy.ts is published by that lane and replaces this file) — upgrade: read the user's Free mode switch
export async function freeMode(_tx: Tx, _userId: string): Promise<boolean> { return false; }
