/** Session values without their real value (names, labels, source, validity). Server only; nothing here decrypts. */
export { sessionValueMeta, type SessionValueSource } from "@orchesh/db";

export interface SessionValueMeta {
  name: string;
  label: string;
  source: import("@orchesh/db").SessionValueSource;
  valid: boolean;
  updatedAt: Date;
}
