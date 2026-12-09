/**
 * #5 WORKFLOWS (D-wf1): the values of one workflow run, by NAME. The run's work session holds them in the vault:
 * a value is a `session_values` row (encrypted, hashed, validated by its name), a file is a `session_files` row with
 * its blob under `u/<user>/…`. Code reads a real value only to hand it to the one act that uses it (a skill run's
 * input, an e-mail body); nothing here logs or returns it to a model (R2).
 */
import { putSessionValue, readValueForTyping, sessionFile, type Tx } from "@orchesh/db";
import { DOWNLOAD_MAX_BYTES, isSecretName, isSessionFileName, isSessionValueName } from "@orchesh/shared";
import { blobStoreFromEnv } from "@orchesh/vault";
import { putSessionBytes } from "../sessions-api";
import type { WorkflowScope } from "./types";

const VALUE_MAX = 4096;
/** A file a block saves (an extract table, a copied download): the download cap. */
const FILE_MAX = DOWNLOAD_MAX_BYTES;

/** A scope refusal. The message holds a NAME or a plain reason, never a value. */
export class ScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScopeError";
  }
}

/** The workflow run's scope in the caller's transaction. */
export function sessionScope(tx: Tx, o: { userId: string; sessionId: string }): WorkflowScope {
  return {
    async get(name) {
      // J4: a secret (a password, a PIN) never leaves through a workflow block; the skill's own login fill types it (D-cc1).
      if (!isSessionValueName(name) || isSecretName(name)) return null;
      const v = await readValueForTyping(tx, o.sessionId, name);
      return v && v.value !== "" ? v.value : null;
    },
    async put(name, label, value) {
      if (!isSessionValueName(name)) throw new ScopeError(`${name.slice(0, 80)} is not a value name.`);
      if (!value.trim() || value.length > VALUE_MAX) throw new ScopeError(`The value ${name} is empty or too long.`);
      await putSessionValue(tx, { userId: o.userId, sessionId: o.sessionId, name, value, source: "you", label: label.slice(0, 120) });
    },
    async file(name) {
      if (!isSessionFileName(name)) return null;
      const f = await sessionFile(tx, o.sessionId, name);
      if (!f || !f.s3Key.startsWith(`u/${o.userId}/`)) return null; // the blob must sit under this user
      const bytes = await blobStoreFromEnv().get(f.s3Key).catch(() => null);
      return bytes ? { fileName: f.fileName, mime: f.mime, bytes } : null;
    },
    async putFile(name, fileName, mime, bytes) {
      if (!isSessionFileName(name)) throw new ScopeError(`${name.slice(0, 80)} is not a file name.`);
      if (!bytes.length || bytes.length > FILE_MAX) throw new ScopeError(`The file ${name} is empty or too big.`);
      await putSessionBytes(tx, { id: o.userId }, { sessionId: o.sessionId, name, fileName, mime, bytes: Buffer.from(bytes) });
    },
  };
}

/**
 * The scope an executor gets: reads only the names the block declares it reads, writes only the names it declares it
 * makes. A name outside that is refused (the block fails), so a block can never reach a value the owner did not wire.
 */
export function guardedScope(inner: WorkflowScope, o: { reads: readonly string[]; writes: readonly string[] }): WorkflowScope {
  const reads = new Set(o.reads);
  const writes = new Set(o.writes);
  const canRead = (name: string) => {
    if (!reads.has(name)) throw new ScopeError(`This block does not read ${name.slice(0, 80)}.`);
  };
  return {
    get: async (name) => { canRead(name); return inner.get(name); },
    put: async (name, label, value) => {
      if (!writes.has(name)) throw new ScopeError(`This block does not make ${name.slice(0, 80)}.`);
      await inner.put(name, label, value);
    },
    file: async (name) => { canRead(name); return inner.file(name); },
    putFile: async (name, fileName, mime, bytes) => {
      if (!writes.has(name)) throw new ScopeError(`This block does not make ${name.slice(0, 80)}.`);
      if (!inner.putFile) throw new ScopeError("This block cannot save files.");
      await inner.putFile(name, fileName, mime, bytes);
    },
  };
}
