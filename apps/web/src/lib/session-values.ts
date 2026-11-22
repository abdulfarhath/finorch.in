/** Session values without their real value (names, labels, source, validity). Server only; nothing here decrypts. */
import type { Tx } from "@orchesh/db";
import type { ENUMS } from "@orchesh/shared";

export type SessionValueSource = (typeof ENUMS.sessionValueSource)[number];

export interface SessionValueMeta {
  name: string;
  label: string;
  source: SessionValueSource;
  valid: boolean;
  updatedAt: Date;
}

/** Value names of a work session -> their metadata. */
export async function sessionValueMeta(_tx: Tx, _sessionId: string | null): Promise<Map<string, SessionValueMeta>> {
  // shortcut: empty until FX1.2 adds session_values — upgrade: read session_values of the session (FX1.2)
  return new Map();
}
