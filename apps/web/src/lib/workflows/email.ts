/**
 * #14 (D-wf1) the EMAIL block. CODE fills everything real; the stored block holds NAMES only (R2):
 *  - recipients: `block.to` are value names; code reads each value, checks it is an email address (a comma list is fine);
 *  - subject / body: the owner's (or the AI's) text with `{session.x}` placeholders; code fills each from the run's values.
 *    The AI may draft that text, but only with NAMES: a text that already holds the real value of a placeholder or of a
 *    recipient would be a value typed by the AI, so the block refuses ("valueInText");
 *  - attachments: `file.x` names, read through `scope.file`.
 * A header-injection guard refuses a CR / LF in the subject or an address. A secret (a password) is never sent.
 * Free mode (ctx.free): a KNOWN recipient is sent to without asking; a NEW one asks the owner once per workflow
 * (targets.ts). Free mode off asks before every send (D-cc2).
 */
import type { Tx } from "@orchesh/db";
import { EMAIL_HTTP_TERMS as T, fillTemplate, isSecretName, templateNames, textHoldsValue, type WorkflowBlock } from "@orchesh/shared";
import { gateTargets, normalizeAddress, targetHash, type GateDeps } from "./targets";
import type { BlockExecutor, BlockResult, MailSender, RunOpts, WorkflowScope } from "./types";
import { connectedMailSender } from "./mail-senders";

type EmailBlock = Extract<WorkflowBlock, { kind: "email" }>;
export const MAX_MAIL_BYTES = 20 * 1024 * 1024;
const ADDRESS = /^[A-Za-z0-9._%+'-]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
/** A value of fewer than this many letters / digits is too short to tell a leak from a common word. */
const MIN_LEAK = 3;

export interface EmailDeps extends GateDeps {
  sender: MailSender;
}

const failed = (note: string): BlockResult => ({ kind: "ended", outcome: "failed", note });

/** The addresses a value holds ("a@x.in, b@y.in"), lower-cased and unique; null when any part is not an address. */
export function addressesIn(value: string): string[] | null {
  if (/[\r\n]/.test(value)) return null;
  const parts = value.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length || !parts.every((p) => ADDRESS.test(p) && p.length <= 254)) return null;
  return [...new Set(parts.map(normalizeAddress))];
}

/** Does the template text (placeholders removed) already hold this value? Addresses: the full address or its name part. */
function holds(template: string, value: string, isAddress: boolean): boolean {
  if (value.replace(/[^\p{L}\p{N}]/gu, "").length < MIN_LEAK) return false;
  if (isAddress) {
    const low = template.toLowerCase();
    for (const a of addressesIn(value) ?? []) {
      const local = a.split("@")[0]!;
      if (low.includes(a) || (local.length >= 4 && textHoldsValue(template, local))) return true;
    }
    return false;
  }
  return textHoldsValue(template, value);
}

export function makeEmailExecutor(deps: EmailDeps): BlockExecutor<EmailBlock> {
  return {
    async run(tx: Tx, ctx, block, scope: WorkflowScope, opts?: RunOpts): Promise<BlockResult> {
      // 1. Recipients (by name).
      const addresses: string[] = [];
      const real: { value: string; address: boolean }[] = [];
      for (const name of block.to) {
        if (isSecretName(name)) return failed(T.secretName(name));
        const v = await scope.get(name);
        if (v === null || !v.trim()) return failed(T.noValue(name));
        const list = addressesIn(v);
        if (!list) return failed(/[\r\n]/.test(v) ? T.newline(name) : T.badAddress(name));
        addresses.push(...list);
        real.push({ value: v, address: true });
      }
      const to = [...new Set(addresses)];
      if (to.length > 10) return failed(T.badAddress(block.to[0]!));

      // 2. Subject and body: code fills the placeholders. A name with no value fails by NAME.
      const filled = new Map<string, string>();
      for (const name of [...new Set([...templateNames(block.subject), ...templateNames(block.body)])]) {
        if (isSecretName(name)) return failed(T.secretName(name));
        const v = await scope.get(name);
        if (v === null) return failed(T.noValue(name));
        filled.set(name, v);
        real.push({ value: v, address: false });
      }
      // R2: the stored text must hold names only. A text with a real value in it was typed by the AI, not by code.
      const bare = (t: string) => t.replace(/\{(?:session|file)\.[a-z0-9_]+\}/g, " ");
      for (const text of [block.subject, block.body]) {
        if (real.some((r) => holds(bare(text), r.value, r.address))) return failed(T.valueInText);
      }
      const subject = fillTemplate(block.subject, (n) => filled.get(n));
      const text = fillTemplate(block.body, (n) => filled.get(n));
      if (/[\r\n]/.test(subject)) return failed(T.newline("the subject"));

      // 3. Files (by name).
      const attachments: { fileName: string; mime: string; bytes: Uint8Array }[] = [];
      let size = 0;
      for (const name of block.attachments) {
        const f = await scope.file(name);
        if (!f) return failed(T.noFile(name));
        size += f.bytes.byteLength;
        attachments.push(f);
      }
      if (size > MAX_MAIL_BYTES) return failed(T.tooBig);

      // 4. Is a mail connected? (Before asking the owner anything.)
      if ((await deps.sender.name(tx, ctx.userId)) === null) return failed(T.noMail);

      // 5. Ask once per workflow for a new recipient (free mode off: before every send).
      const gate = await gateTargets(tx, ctx, block, "email", to.map((a) => ({ hash: targetHash(ctx.userId, "email", normalizeAddress(a)), show: a })), deps);
      if (gate.kind === "stop") return failed(gate.note);
      if (gate.kind === "ask") return gate.result;

      // 6. Send. A failure note comes from the sender (a plain word, never a token or an address).
      const mail = { to, subject, text, attachments };
      if (opts?.deferSend) {
        // M2: the engine commits first and calls this after the commit, in its own transaction (never inside the run's).
        return { kind: "send", note: T.sending, perform: async (t) => { const r = await deps.sender.send(t, ctx.userId, mail); return r.ok ? { ok: true, note: T.sent } : r; } };
      }
      const r = await deps.sender.send(tx, ctx.userId, mail);
      return r.ok ? { kind: "ended", outcome: "done", note: T.sent } : failed(r.note);
    },
  };
}

/** The engine's executor: the user's connected Gmail / Outlook (mail-senders.ts). */
export const emailExecutor: BlockExecutor<EmailBlock> = makeEmailExecutor({ sender: connectedMailSender() });
