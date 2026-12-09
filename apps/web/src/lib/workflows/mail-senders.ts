/**
 * #14 (D-wf1): `MailSender`s for the email block, reusing the connectors' own tokens (lib/connections/tokens.ts
 * `accessTokenIn`: opens the sealed token, refreshes it, marks a dead link `expired`; the token never leaves this file).
 *  - Gmail: users.messages.send with a raw MIME message (text + attachments), host gmail.googleapis.com only.
 *  - Outlook: Microsoft Graph `POST /me/sendMail` with fileAttachments, host graph.microsoft.com only.
 *  - SMTP: behind `SmtpTransport`; the repo has no SMTP library, so the default transport refuses (shortcut below).
 * `connectedMailSender()` uses the user's connected one (Gmail first, then Outlook, then SMTP settings). Tests give a
 * fake `fetch` (connections/fake-fetch.ts); no test makes a real call. A failure note is a plain word: never a token,
 * an address or a reply body.
 */
import { type Tx } from "@orchesh/db";
import { dbStore, ConnectionError, accessTokenIn, type ConnStore } from "@/lib/connections/tokens";
import { GMAIL_API, oneLine } from "@/lib/connections/providers/gmail";
import { GRAPH } from "@/lib/connections/providers/microsoft";
import type { MailSender, OutgoingMail } from "./types";

export interface SenderDeps {
  /** The connection store (default: the caller's transaction). */
  store?: (tx: Tx) => ConnStore;
  fetch?: typeof fetch;
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const wrap76 = (s: string) => s.replace(/.{76}/g, "$&\r\n");
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
/** A file name safe in a header: no path, no quote, no control character. */
const safeName = (n: string) => (oneLine(n).replace(/[\\/"<>:|?*]/g, "_").slice(0, 120) || "file");
const safeMime = (m: string) => (/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(m) ? m : "application/octet-stream");

/** The mail as an RFC 5322 message: a text part and one part per file (every line CRLF). Exported for the SMTP transport and tests. */
export function mailMime(mail: OutgoingMail, boundary = `finorch-${Math.random().toString(36).slice(2, 12)}`): string {
  const head = [
    `To: ${mail.to.map(oneLine).join(", ")}`,
    `Subject: ${encodeWord(oneLine(mail.subject))}`,
    "MIME-Version: 1.0",
  ];
  const text = wrap76(Buffer.from(mail.text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64"));
  const textPart = ["Content-Type: text/plain; charset=\"UTF-8\"", "Content-Transfer-Encoding: base64", "", text];
  if (!mail.attachments.length) return [...head, ...textPart].join("\r\n");
  const parts = mail.attachments.flatMap((a) => {
    const n = encodeWord(safeName(a.fileName));
    return [
      `--${boundary}`, `Content-Type: ${safeMime(a.mime)}; name="${n}"`, `Content-Disposition: attachment; filename="${n}"`,
      "Content-Transfer-Encoding: base64", "", wrap76(b64(a.bytes)),
    ];
  });
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}`, ...textPart, ...parts, `--${boundary}--`, ""].join("\r\n");
}

function whyNote(e: unknown): string {
  if (e instanceof ConnectionError) return e.why === "expired" ? "The mail link ended. Connect it again." : e.why === "unavailable" ? "The mail app did not answer. Try again." : "No mail is connected.";
  return "The mail app did not accept the mail.";
}

type Result = { ok: true } | { ok: false; note: string };
const GRAPH_FILE_MAX = 3 * 1024 * 1024; // Graph's inline fileAttachment limit (larger files need an upload session)

async function post(f: typeof fetch, url: string, token: string, body: unknown): Promise<number> {
  const r = await f(url, {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(30_000),
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  await r.body?.cancel().catch(() => undefined);
  return r.status;
}

function connectorSender(provider: "gmail" | "outlook", app: string, deps: SenderDeps): MailSender {
  const storeOf = (tx: Tx) => (deps.store ?? dbStore)(tx);
  return {
    async name(tx) {
      const row = await storeOf(tx).get(provider);
      return row && row.status === "connected" ? app : null;
    },
    async send(tx, _userId, mail): Promise<Result> {
      const f = deps.fetch ?? fetch;
      const store = storeOf(tx);
      try {
        const go = async (failed?: string) => {
          const token = await accessTokenIn(store, provider, { ...(deps.fetch ? { fetch: deps.fetch } : {}), ...(failed ? { failed } : {}) });
          const status = provider === "gmail"
            ? await post(f, `${GMAIL_API}/messages/send`, token, { raw: Buffer.from(mailMime(mail), "utf8").toString("base64url") })
            : await post(f, `${GRAPH}/me/sendMail`, token, {
              message: {
                subject: mail.subject,
                body: { contentType: "Text", content: mail.text },
                toRecipients: mail.to.map((address) => ({ emailAddress: { address } })),
                attachments: mail.attachments.map((a) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name: safeName(a.fileName), contentType: safeMime(a.mime), contentBytes: b64(a.bytes) })),
              },
              saveToSentItems: true,
            });
          return { status, token };
        };
        if (provider === "outlook" && mail.attachments.some((a) => a.bytes.byteLength > GRAPH_FILE_MAX)) {
          return { ok: false, note: "A file is too big for Outlook (3 MB). Use Gmail or a smaller file." };
        }
        let r = await go();
        if (r.status === 401) r = await go(r.token); // one new token and one more try, as the connectors do
        if (r.status === 401) {
          await store.setStatus(provider, "expired").catch(() => undefined);
          return { ok: false, note: "The mail link ended. Connect it again." };
        }
        return r.status >= 200 && r.status < 300 ? { ok: true } : { ok: false, note: "The mail app did not accept the mail." };
      } catch (e) {
        return { ok: false, note: whyNote(e) };
      }
    },
  };
}

export const gmailSender = (deps: SenderDeps = {}): MailSender => connectorSender("gmail", "Gmail", deps);
export const outlookSender = (deps: SenderDeps = {}): MailSender => connectorSender("outlook", "Outlook", deps);

// ── SMTP behind an interface ──────────────────────────────────────────────────────────────────────────────

export interface SmtpConfig { host: string; port: number; user: string; from: string }
export interface SmtpTransport {
  /** Sends the finished message; `secret` is the SMTP password, read by code from the vault for this call only. */
  deliver(cfg: SmtpConfig, secret: string, o: { to: string[]; raw: string }): Promise<void>;
}
// shortcut: no SMTP library in the repo, so the default transport refuses and no SMTP settings exist yet — upgrade: add `nodemailer` (or a small SMTP client) as the transport, with the settings page and the password in the vault (session.smtp_password)
export const refusingSmtp: SmtpTransport = { async deliver() { throw new Error("smtp transport not installed"); } };

export function smtpSender(o: {
  config: (tx: Tx, userId: string) => Promise<{ cfg: SmtpConfig; secret: string } | null>;
  transport?: SmtpTransport;
}): MailSender {
  return {
    async name(tx, userId) { return (await o.config(tx, userId)) ? "your mail server" : null; },
    async send(tx, userId, mail): Promise<Result> {
      const c = await o.config(tx, userId);
      if (!c) return { ok: false, note: "No mail is set up." };
      try {
        await (o.transport ?? refusingSmtp).deliver(c.cfg, c.secret, { to: mail.to, raw: `From: ${oneLine(c.cfg.from)}\r\n${mailMime(mail)}` });
        return { ok: true };
      } catch {
        return { ok: false, note: "The mail server did not accept the mail." };
      }
    },
  };
}

/** The user's connected mail: Gmail, else Outlook, else SMTP settings (none yet). */
export function connectedMailSender(deps: SenderDeps & { smtp?: MailSender } = {}): MailSender {
  const list = [gmailSender(deps), outlookSender(deps), ...(deps.smtp ? [deps.smtp] : [])];
  const pick = async (tx: Tx, userId: string) => {
    for (const s of list) { const n = await s.name(tx, userId); if (n) return { s, n }; }
    return null;
  };
  return {
    async name(tx, userId) { return (await pick(tx, userId))?.n ?? null; },
    async send(tx, userId, mail) {
      const p = await pick(tx, userId);
      return p ? p.s.send(tx, userId, mail) : { ok: false, note: "No mail is connected." };
    },
  };
}
