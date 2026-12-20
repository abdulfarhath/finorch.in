/**
 * D-161: the Gmail connector. Own fetch calls to the official Gmail API (gmail.googleapis.com/gmail/v1); no
 * third-party code. Scopes: openid email gmail.readonly gmail.compose (compose = make and send a prepared reply;
 * Gmail's restricted scopes need Google's check before users other than the owner's test users can connect).
 *
 * Value-blind (R2/R3): the brain names mails by number (`session.mail_3_subject`); code keeps the real sender,
 * subject, date, id and text in the session vault and returns names and counts only. The reply text is a value the
 * user gave (`session.reply_text`), never words of the AI. Sending is kind "send": the approve card first (D-cc2).
 */
import { type ConnectorTool, type ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { GOOGLE_ID_RE, googleProvider, idOf, isValueName, okJson, plural, putOrClear } from "./google";

export const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
export const GMAIL_SCOPES = [
  "openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose",
] as const;

registerProvider(googleProvider({ id: "gmail", name: "Gmail", scopes: GMAIL_SCOPES, apiHosts: ["gmail.googleapis.com"] }));

// ── mail refs: "mail_3", "session.mail_3", or any value of mail 3 ("session.mail_3_subject") ──
const MAIL_REF = /^(?:session\.)?mail_([1-9]|1[0-9]|20)(?:_(?:id|from|subject|date|text))?$/;
// A bare ref ("mail_3") becomes its value name ("session.mail_3") before run-tool's secret check, which takes a bare
// letters-and-digits word for a secret (hints.ts mixedToken) but never a value name.
const zMailRef = z.string().regex(MAIL_REF, "name a mail: session.mail_<n>").transform((r) => (r.startsWith("session.") ? r : `session.${r}`));
const mailNo = (ref: string) => Number(MAIL_REF.exec(ref)![1]);
const REPLY_REF = /^(?:session\.)?mail_([1-9]|1[0-9]|20)_reply$/;
const zValueName = z.string().refine(isValueName, "a value name: session.<name>");

type Header = { name?: string; value?: string };
type Part = { mimeType?: string; filename?: string; body?: { data?: string; size?: number }; parts?: Part[]; headers?: Header[] };
type Message = { id?: string; threadId?: string; payload?: Part };

const header = (m: Message, name: string) =>
  m.payload?.headers?.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value ?? "";

/** A header value safe to write back into a header: no CR, LF or other control characters. */
export const oneLine = (s: string) => s.replace(/\p{Cc}+/gu, " ").replace(/\s+/g, " ").trim();

/** The plain text of a message: its text/plain part, else its text/html part without tags. Attachments are skipped. */
export function mailText(p: Part | undefined): string {
  const found: { plain: string[]; html: string[] } = { plain: [], html: [] };
  const walk = (x: Part | undefined, depth: number) => {
    if (!x || depth > 10) return;
    if (!x.filename && x.body?.data) {
      const text = Buffer.from(x.body.data, "base64url").toString("utf8");
      if (x.mimeType === "text/plain") found.plain.push(text);
      else if (x.mimeType === "text/html") found.html.push(text);
    }
    for (const c of x.parts ?? []) walk(c, depth + 1);
  };
  walk(p, 0);
  if (found.plain.length) return found.plain.join("\n").trim();
  return found.html.join("\n")
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n\s*\n+/g, "\n").trim();
}

/** The addresses in a From / Reply-To header ("A <a@x.in>, b@y.in" -> "a@x.in, b@y.in"); "" when none. */
export function addressesOf(h: string): string {
  const out = [...oneLine(h).matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g)].map((m) => m[0]);
  return [...new Set(out)].slice(0, 10).join(", ");
}

/** RFC 2047 for a header with non-ASCII text. */
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);

/** "Re: x" for a reply to a mail with subject "x" (kept when it already starts with Re:). */
export function replySubject(subject: string): string {
  const s = oneLine(subject);
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

/** The reply as an RFC 5322 message (base64 text body), for Gmail's `raw`. */
export function replyMime(o: { to: string; subject: string; messageId: string; references: string; text: string }): string {
  const re = replySubject(o.subject);
  const id = /^<[^<>\s]{1,500}>$/.test(oneLine(o.messageId)) ? oneLine(o.messageId) : "";
  const refs = id ? oneLine(`${o.references} ${id}`).split(" ").filter((r) => /^<[^<>\s]{1,500}>$/.test(r)).slice(-20).join(" ") : "";
  const body = Buffer.from(o.text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  return [
    `To: ${oneLine(o.to)}`,
    `Subject: ${encodeWord(re)}`,
    ...(id ? [`In-Reply-To: ${id}`, `References: ${refs}`] : []),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=\"UTF-8\"",
    "Content-Transfer-Encoding: base64",
    "",
    body,
  ].join("\r\n");
}

const MAIL_FIELDS = ["id", "from", "subject", "date", "text", "reply", "reply_to", "reply_subject"] as const;
const LIST_MAX = 20;

/** D-rev-conn-fix: after a shorter list, mail numbers past the new count must not keep the old mails' values. */
async function clearFrom(ctx: ToolCtx, first: number): Promise<void> {
  for (let k = first; k <= LIST_MAX; k++) for (const f of MAIL_FIELDS) await putOrClear(ctx, `mail_${k}_${f}`, `mail ${k} ${f}`, "");
}

// shortcut: unread inbox only, no search words, no next page — upgrade: a code-built query + page token (SHORTCUTS 290)
const listUnread: ConnectorTool<{ max?: number }> = {
  name: "gmail.list_unread",
  description: "List the unread mail in the Gmail inbox (max 20). Saves sender, subject, date and id of each mail as session.mail_<n>_from, _subject, _date, _id.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(20).optional() }),
  async run(ctx, input) {
    const max = input.max ?? 10;
    const q = new URLSearchParams({ q: "is:unread in:inbox", maxResults: String(max) });
    const list = await okJson<{ messages?: { id?: string }[] }>(await ctx.authFetch(`${GMAIL_API}/messages?${q}`), "gmail list");
    const ids = (list.messages ?? []).map((m) => m.id ?? "").filter((id) => GOOGLE_ID_RE.test(id)).slice(0, max);
    if (!ids.length) {
      await clearFrom(ctx, 1);
      return { stored: [], summary: "There is no unread mail." };
    }
    let n = 0;
    for (const id of ids) {
      const meta = new URLSearchParams({ format: "metadata" });
      for (const h of ["From", "Subject", "Date"]) meta.append("metadataHeaders", h);
      const m = await okJson<Message>(await ctx.authFetch(`${GMAIL_API}/messages/${id}?${meta}`), "gmail message");
      n++;
      ctx.progress?.({ unit: "mail", title: oneLine(header(m, "Subject")) });
      await ctx.putValue(`mail_${n}_id`, `mail ${n} id`, id);
      await putOrClear(ctx, `mail_${n}_from`, `mail ${n} sender`, oneLine(header(m, "From")));
      await putOrClear(ctx, `mail_${n}_subject`, `mail ${n} subject`, oneLine(header(m, "Subject")));
      await putOrClear(ctx, `mail_${n}_date`, `mail ${n} date`, oneLine(header(m, "Date")));
      // D-161 review: the text and a reply prepared for the mail that had this number before are not this mail's.
      await putOrClear(ctx, `mail_${n}_text`, `mail ${n} text`, "");
      await putOrClear(ctx, `mail_${n}_reply`, `prepared reply to mail ${n}`, "");
      await putOrClear(ctx, `mail_${n}_reply_to`, `mail ${n} reply address`, "");
      await putOrClear(ctx, `mail_${n}_reply_subject`, `subject of the reply to mail ${n}`, "");
    }
    await clearFrom(ctx, n + 1);
    const names = n === 1 ? "session.mail_1" : `session.mail_1 to session.mail_${n}`;
    return { stored: [], summary: `${plural(n, "unread mail")} saved as ${names} (sender, subject, date and id of each).` };
  },
};

const readMail: ConnectorTool<{ mail: string }> = {
  name: "gmail.read",
  description: "Read the text of one mail from the unread list (mail: session.mail_<n>). Saves it as session.mail_<n>_text.",
  kind: "read",
  input: z.strictObject({ mail: zMailRef }),
  async run(ctx, input) {
    const n = mailNo(input.mail);
    const id = await idOf(ctx.getValue?.bind(ctx), `session.mail_${n}_id`);
    if (!id) return { stored: [], summary: `There is no mail ${n}. List the unread mail first.` };
    const m = await okJson<Message>(await ctx.authFetch(`${GMAIL_API}/messages/${id}?format=full`), "gmail message");
    const text = mailText(m.payload);
    if (!text) return { stored: [], summary: `Mail ${n} has no text.` };
    ctx.progress?.({ unit: "mail", title: oneLine(header(m, "Subject")) });
    await ctx.putValue(`mail_${n}_text`, `mail ${n} text`, text);
    const lines = text.split(/\n+/).filter((l) => l.trim()).length;
    return { stored: [], summary: `Read mail ${n}: ${plural(lines, "line")} saved as session.mail_${n}_text.` };
  },
};

const prepareReply: ConnectorTool<{ mail: string; text: string }> = {
  name: "gmail.prepare_reply",
  description: "Prepare a reply to one mail in Gmail (it is not sent). mail: session.mail_<n>; text: the value name of the reply text the user gave (session.x). Saves session.mail_<n>_reply.",
  kind: "prepare",
  input: z.strictObject({ mail: zMailRef, text: zValueName }),
  async run(ctx, input) {
    const n = mailNo(input.mail);
    const id = await idOf(ctx.getValue?.bind(ctx), `session.mail_${n}_id`);
    if (!id) return { stored: [], summary: `There is no mail ${n}. List the unread mail first.` };
    const text = await ctx.getValue?.(input.text);
    if (!text?.trim()) return { stored: [], summary: `There is no reply text in ${input.text}. Ask the user for it.` };
    const meta = new URLSearchParams({ format: "metadata" });
    for (const h of ["From", "Reply-To", "Subject", "Message-ID", "References"]) meta.append("metadataHeaders", h);
    const m = await okJson<Message>(await ctx.authFetch(`${GMAIL_API}/messages/${id}?${meta}`), "gmail message");
    const to = addressesOf(header(m, "Reply-To")) || addressesOf(header(m, "From"));
    if (!to) return { stored: [], summary: `Mail ${n} has no address to reply to.` };
    const raw = Buffer.from(replyMime({
      to, subject: header(m, "Subject"), messageId: header(m, "Message-ID"), references: header(m, "References"), text,
    }), "utf8").toString("base64url");
    const threadId = m.threadId && GOOGLE_ID_RE.test(m.threadId) ? m.threadId : undefined;
    const made = await okJson<{ id?: string }>(await ctx.authFetch(`${GMAIL_API}/drafts`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: { raw, ...(threadId ? { threadId } : {}) } }),
    }), "gmail prepare");
    if (!made.id || !GOOGLE_ID_RE.test(made.id)) throw new Error("gmail prepare: no id");
    await ctx.putValue(`mail_${n}_reply`, `prepared reply to mail ${n}`, made.id);
    await ctx.putValue(`mail_${n}_reply_to`, `mail ${n} reply address`, to);
    // The card names the reply's own subject (Re: ...), not the list's subject of whatever mail now holds this number.
    await ctx.putValue(`mail_${n}_reply_subject`, `subject of the reply to mail ${n}`, replySubject(header(m, "Subject")));
    return { stored: [], summary: `Prepared a reply to mail ${n} in Gmail. It is not sent. Saved as session.mail_${n}_reply. To send it, use gmail.send_reply: the user says yes first.` };
  },
};

type SendIn = { reply: string; subject?: string; to?: string };
const sendReply: ConnectorTool<{ reply: string; subject: string; to: string }> = {
  name: "gmail.send_reply",
  description: "Send a prepared reply (reply: session.mail_<n>_reply). The user sees who gets it and says yes first.",
  kind: "send",
  sendWhat: "the prepared reply",
  // The card names the subject and the address by their value names (labels only; the user's card shows the address).
  input: z.strictObject({ reply: z.string().regex(REPLY_REF, "name a prepared reply: session.mail_<n>_reply"), subject: z.string().optional(), to: z.string().optional() })
    .transform((x: SendIn) => {
      const n = Number(REPLY_REF.exec(x.reply)![1]);
      return { reply: `session.mail_${n}_reply`, subject: `session.mail_${n}_reply_subject`, to: `session.mail_${n}_reply_to` };
    }),
  recipient: (input) => input.to,
  async run(ctx, input) {
    const n = Number(REPLY_REF.exec(input.reply)![1]);
    const id = await idOf(ctx.getValue?.bind(ctx), input.reply);
    if (!id) return { stored: [], summary: `There is no prepared reply to mail ${n}.` };
    await okJson<{ id?: string }>(await ctx.authFetch(`${GMAIL_API}/drafts/send`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }),
    }), "gmail send");
    return { stored: [], summary: `Sent the reply to mail ${n}.` };
  },
};

export const GMAIL_TOOLS = [listUnread, readMail, prepareReply, sendReply] as unknown as ConnectorTool[];
registerTools("gmail", GMAIL_TOOLS);
