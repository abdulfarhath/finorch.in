/**
 * D-162: the Outlook connector (Microsoft 365 and outlook.com mail through Microsoft Graph v1.0). Our own fetch calls
 * to the official API; no third-party code.
 *
 * Tools (R2/R3: inputs are value NAMES only; what a tool reads goes to the vault; summaries are counts):
 *   outlook.list_unread    read     the newest unread inbox mails -> session.outlook_mail_1 … _N
 *   outlook.read           read     one mail in full -> session.<mail>_text (a long one becomes a session file)
 *   outlook.prepare_reply  prepare  a reply in the user's own mailbox (not sent) -> session.<mail>_reply (+ _reply_to)
 *   outlook.search         read     mails that match words and / or a date range -> session.outlook_mail_1 … _N
 *   outlook.save_attachments read   a mail's file attachments -> session files file.<mail>_file_1 … (ctx.putFile)
 *   outlook.calendar       read     calendar items between two days (India time) -> session.outlook_event_1 … _N
 *   outlook.prepare_mail   prepare  a new mail in the user's own Drafts (not sent) -> session.<text>_mail (+ _mail_to)
 *   outlook.send           send     sends a prepared reply; only after the user's Yes on the approve card (D-cc2)
 *   outlook.send_mail      send     sends a prepared new mail; only after the user's Yes
 * The search, attachment and calendar queries are copied from vcfo-suite (graph-mail.ts); the new-mail body from
 * firm-os `createDraft`.
 */
import type { ConnectorTool, ToolCtx } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import {
  attachmentContentType, attachmentFileName, attachmentListPath, CALENDAR_PREFER, calendarQuery, kqlSafe, mailSearchQuery,
} from "./graph-mail";
import { graph, graphJson, msProvider, plural, putFileOr, readRef, refBase, seg, spaced, zRef } from "./microsoft";
import { FILE_MAX_BYTES } from "../../session-upload";

export const OUTLOOK_SCOPES = ["openid", "email", "offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send", "Calendars.Read"] as const;

registerProvider(msProvider("outlook", "Outlook", OUTLOOK_SCOPES));

type Address = { emailAddress?: { name?: string; address?: string } };
type Mail = {
  id: string; subject?: string; from?: Address; toRecipients?: Address[]; ccRecipients?: Address[];
  receivedDateTime?: string; bodyPreview?: string; hasAttachments?: boolean; body?: { content?: string };
};
const addr = (a?: Address) => a?.emailAddress?.address ?? "";
const who = (a?: Address) => {
  const n = a?.emailAddress?.name;
  const e = addr(a);
  return n && n !== e ? `${n} <${e}>` : e;
};

/** Saves each mail as session.outlook_mail_1 … (a ref: Graph id + what the user may see on a card). The count. */
async function saveMails(ctx: ToolCtx, mails: readonly Mail[], word: string): Promise<number> {
  let n = 0;
  for (const m of mails) {
    if (typeof m.id !== "string") continue;
    n++;
    ctx.progress?.({ unit: "mail", title: m.subject ?? "" });
    await ctx.putValue(`outlook_mail_${n}`, `${word} ${n} (Outlook)`, JSON.stringify({
      k: "outlook_mail", id: m.id, from: who(m.from), subject: m.subject ?? "", received: m.receivedDateTime ?? "",
      preview: m.bodyPreview ?? "", attachments: !!m.hasAttachments,
    }));
  }
  return n;
}

const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "a day like 2026-12-07");
const DAY_MS = 86_400_000;

const listUnread: ConnectorTool<{ max: number }> = {
  name: "outlook.list_unread",
  description: "Read the newest unread mails in the Outlook inbox (max 1 to 20, default 10). Saves each mail as session.outlook_mail_1, session.outlook_mail_2 and so on.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(20).default(10) }),
  async run(ctx, { max }) {
    // Microsoft refuses $orderby with a $filter on another field unless the $orderby field is in the $filter first.
    const q = `$filter=${encodeURIComponent("receivedDateTime ge 1900-01-01T00:00:00Z and isRead eq false")}`
      + `&$orderby=${encodeURIComponent("receivedDateTime desc")}&$top=${max}`
      + "&$select=id,subject,from,receivedDateTime,bodyPreview,hasAttachments";
    const j = await graphJson<{ value?: Mail[] }>(ctx, `/me/mailFolders/inbox/messages?${q}`);
    const n = await saveMails(ctx, (j.value ?? []).slice(0, max), "Unread mail");
    return { stored: [], summary: n ? `Read ${plural(n, "unread mail", "unread mails")}.` : "There are no unread mails." };
  },
};

const readMail: ConnectorTool<{ mail: string }> = {
  name: "outlook.read",
  description: "Read one Outlook mail in full. `mail`: a mail name from outlook.list_unread (session.outlook_mail_1). Saves its text as session.<mail>_text.",
  kind: "read",
  input: z.strictObject({ mail: zRef }),
  async run(ctx, { mail }) {
    const ref = await readRef(ctx, mail, "outlook_mail");
    if (!ref) return { stored: [], summary: "That is not an Outlook mail. Use a name from outlook.list_unread or outlook.search." };
    const m = await graphJson<Mail>(ctx, `/me/messages/${seg(ref.id)}?$select=subject,from,toRecipients,ccRecipients,receivedDateTime,body,hasAttachments`, {
      headers: { prefer: 'outlook.body-content-type="text"' },
    });
    const text = [
      `From: ${who(m.from)}`,
      `To: ${(m.toRecipients ?? []).map(who).join(", ")}`,
      ...(m.ccRecipients?.length ? [`Cc: ${m.ccRecipients.map(who).join(", ")}`] : []),
      `Date: ${m.receivedDateTime ?? ""}`,
      `Subject: ${m.subject ?? ""}`,
      ...(m.hasAttachments ? ["Attachments: yes"] : []),
      "",
      (m.body?.content ?? "").trim(),
    ].join("\n");
    const base = refBase(mail);
    ctx.progress?.({ unit: "mail", title: m.subject ?? "" });
    await ctx.putValue(`${base}_text`, `Text of ${spaced(base)}`, text);
    return { stored: [], summary: "Read 1 mail and saved its text." };
  },
};

const prepareReply: ConnectorTool<{ mail: string; text: string }> = {
  name: "outlook.prepare_reply",
  description: "Prepare a reply to an Outlook mail in the user's mailbox. It is NOT sent. `mail`: a mail name (session.outlook_mail_1); `text`: the name of the value that holds the reply text. Saves session.<mail>_reply for outlook.send.",
  kind: "prepare",
  input: z.strictObject({ mail: zRef, text: zRef }),
  async run(ctx, { mail, text }) {
    const ref = await readRef(ctx, mail, "outlook_mail");
    if (!ref) return { stored: [], summary: "That is not an Outlook mail. Use a name from outlook.list_unread or outlook.search." };
    const body = await ctx.getValue?.(text);
    if (!body?.trim()) return { stored: [], summary: "There is no reply text in that value." };
    const reply = await graphJson<Mail>(ctx, `/me/messages/${seg(ref.id)}/createReply`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (typeof reply.id !== "string") throw new Error("graph: no reply id");
    await graph(ctx, `/me/messages/${seg(reply.id)}`, {
      method: "PATCH", headers: { "content-type": "application/json" },
      body: JSON.stringify({ body: { contentType: "Text", content: body } }),
    });
    const base = refBase(mail);
    let to = (reply.toRecipients ?? []).map(addr).filter(Boolean).join(", ");
    if (!to) {
      // D-rev-conn-fix: a draft with no recipients (Graph left it empty): the reply goes to the mail's Reply-To, else its sender.
      const orig = await graphJson<Mail & { replyTo?: Address[] }>(ctx, `/me/messages/${seg(ref.id)}?$select=from,replyTo`);
      const first = (orig.replyTo ?? []).map(addr).filter(Boolean);
      to = (first.length ? first : [addr(orig.from)].filter(Boolean)).slice(0, 10).join(", ");
      if (to) {
        await graph(ctx, `/me/messages/${seg(reply.id)}`, {
          method: "PATCH", headers: { "content-type": "application/json" },
          body: JSON.stringify({ toRecipients: to.split(", ").map((address) => ({ emailAddress: { address } })) }),
        });
      }
    }
    if (!to) {
      await graph(ctx, `/me/messages/${seg(reply.id)}`, { method: "DELETE" }).catch(() => undefined);
      return { stored: [], summary: "That mail has no address to reply to. Nothing was prepared." };
    }
    await ctx.putValue(`${base}_reply`, `Prepared reply to ${spaced(base)}`, JSON.stringify({ k: "outlook_reply", id: reply.id, subject: reply.subject ?? "" }));
    await ctx.putValue(`${base}_reply_to`, `Address of the reply to ${spaced(base)}`, to);
    return { stored: [], summary: "Prepared 1 reply in Outlook. It is not sent." };
  },
};

const search: ConnectorTool<{ query?: string; from?: string; to?: string; max: number }> = {
  name: "outlook.search",
  description: "Find Outlook mails by words (2 to 120 characters, like a subject word or a form name) and / or by days `from` and `to` (YYYY-MM-DD). Max 1 to 20, default 10. Saves each mail as session.outlook_mail_1, session.outlook_mail_2 and so on.",
  kind: "read",
  input: z.strictObject({ query: z.string().max(120).optional(), from: zDay.optional(), to: zDay.optional(), max: z.number().int().min(1).max(20).default(10) }),
  async run(ctx, { query, from, to, max }) {
    const words = kqlSafe(query ?? "");
    if (query !== undefined && (words.length < 2 || words.length > 120)) return { stored: [], summary: "Search with 2 to 120 characters, like a subject word." };
    if (!words && !from && !to) return { stored: [], summary: "Give search words or days to look in." };
    if (from && to && from > to) return { stored: [], summary: "The first day is after the last day." };
    const j = await graphJson<{ value?: Mail[] }>(ctx, mailSearchQuery({ ...(words ? { query: words } : {}), ...(from ? { fromDate: from } : {}), ...(to ? { toDate: to } : {}), top: max }));
    const n = await saveMails(ctx, (j.value ?? []).slice(0, max), "Mail found");
    return { stored: [], summary: n ? `Found ${plural(n, "mail", "mails")}.` : "No mail matches." };
  },
};

type Attachment = { "@odata.type"?: string; id?: string; name?: string; contentType?: string; size?: number; isInline?: boolean; contentBytes?: string };

const saveAttachments: ConnectorTool<{ mail: string }> = {
  name: "outlook.save_attachments",
  description: "Save the attached files of one Outlook mail in this chat's files (PDF, image, CSV, TXT, XLSX or DOCX, up to 10 MB each, at most 20). `mail`: a mail name (session.outlook_mail_1). Saves file.<mail>_file_1, file.<mail>_file_2 and so on.",
  kind: "read",
  input: z.strictObject({ mail: zRef }),
  async run(ctx, { mail }) {
    const ref = await readRef(ctx, mail, "outlook_mail");
    if (!ref) return { stored: [], summary: "That is not an Outlook mail. Use a name from outlook.list_unread or outlook.search." };
    const base = `/me/messages/${seg(ref.id)}`;
    const list = await graphJson<{ value?: Attachment[] }>(ctx, attachmentListPath(base));
    let kept = 0;
    let skipped = 0;
    for (const a of list.value ?? []) {
      // Only real files: not a picture inside the text, not an attached mail or a cloud link.
      if (a.isInline || a["@odata.type"] !== "#microsoft.graph.fileAttachment" || typeof a.id !== "string") continue;
      if ((a.size ?? 0) > FILE_MAX_BYTES * 1.4) { skipped++; continue; } // the size counts the base64 text too
      const one = await graphJson<Attachment>(ctx, `${base}/attachments/${seg(a.id)}`);
      const bytes = typeof one.contentBytes === "string" ? Buffer.from(one.contentBytes, "base64") : Buffer.alloc(0);
      if (!bytes.length || bytes.length > FILE_MAX_BYTES) { skipped++; continue; }
      ctx.progress?.({ unit: "file", title: attachmentFileName(a.name ?? "attachment") });
      const refused = await putFileOr(ctx, `${refBase(mail)}_file_${kept + 1}`, attachmentFileName(a.name ?? "attachment"), attachmentContentType(a.contentType), bytes);
      if (refused) skipped++;
      else kept++;
    }
    if (!kept && !skipped) return { stored: [], summary: "That mail has no attached files." };
    return { stored: [], summary: `Saved ${plural(kept, "attached file", "attached files")}.${skipped ? ` Did not keep ${skipped}: too large or a type FINORCH does not keep.` : ""}` };
  },
};

type Event = {
  id?: string; subject?: string; start?: { dateTime?: string }; end?: { dateTime?: string }; location?: { displayName?: string };
  organizer?: Address; isAllDay?: boolean; isCancelled?: boolean; isOnlineMeeting?: boolean;
};

const calendar: ConnectorTool<{ from: string; to: string; max: number }> = {
  name: "outlook.calendar",
  description: "Read the Outlook calendar between two days `from` and `to` (YYYY-MM-DD, India time, at most 31 days). Max 1 to 50, default 20. Saves each item as session.outlook_event_1, session.outlook_event_2 and so on.",
  kind: "read",
  input: z.strictObject({ from: zDay, to: zDay, max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { from, to, max }) {
    if (from > to) return { stored: [], summary: "The first day is after the last day." };
    // Both days count: 1 to 31 Dec is 31 days, 1 Dec to 1 Jan is 32.
    if (Date.parse(to) - Date.parse(from) >= 31 * DAY_MS) return { stored: [], summary: "Ask for at most 31 days." };
    const j = await graphJson<{ value?: Event[] }>(ctx, calendarQuery({ fromDate: from, toDate: to, top: max }), { headers: { prefer: CALENDAR_PREFER } });
    let n = 0;
    for (const e of (j.value ?? []).slice(0, max)) {
      if (typeof e.id !== "string") continue;
      n++;
      ctx.progress?.({ unit: "event", title: e.subject ?? "" });
      await ctx.putValue(`outlook_event_${n}`, `Calendar item ${n} (Outlook)`, JSON.stringify({
        k: "outlook_event", subject: e.subject ?? "", start: e.start?.dateTime ?? "", end: e.end?.dateTime ?? "",
        place: e.location?.displayName ?? "", organizer: who(e.organizer), allDay: !!e.isAllDay, cancelled: !!e.isCancelled, online: !!e.isOnlineMeeting,
      }));
    }
    return { stored: [], summary: n ? `Read ${plural(n, "calendar item", "calendar items")}.` : "There is nothing in the calendar on those days." };
  },
};

const zEmail = z.string().email().max(200);

const prepareMail: ConnectorTool<{ to: string; subject: string; text: string }> = {
  name: "outlook.prepare_mail",
  description: "Prepare a new Outlook mail in the user's Drafts. It is NOT sent. `to`: the name of the value that holds the address (or addresses, comma-separated, at most 20); `subject` and `text`: names of the values that hold the subject and the text. Saves session.<text>_mail for outlook.send_mail.",
  kind: "prepare",
  input: z.strictObject({ to: zRef, subject: zRef, text: zRef }),
  async run(ctx, { to, subject, text }) {
    const [toV, subjectV, body] = await Promise.all([ctx.getValue?.(to), ctx.getValue?.(subject), ctx.getValue?.(text)]);
    const addresses = (toV ?? "").split(/[,;\s]+/).map((a) => a.trim()).filter(Boolean);
    if (!addresses.length || addresses.length > 20 || !addresses.every((a) => zEmail.safeParse(a).success)) {
      return { stored: [], summary: "The address value does not hold 1 to 20 mail addresses." };
    }
    if (!subjectV?.trim() || subjectV.length > 300) return { stored: [], summary: "There is no subject in that value." };
    if (!body?.trim() || body.length > 50_000) return { stored: [], summary: "There is no mail text in that value." };
    const draft = await graphJson<Mail>(ctx, "/me/messages", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subject: subjectV.trim(),
        body: { contentType: "Text", content: body },
        toRecipients: addresses.map((address) => ({ emailAddress: { address } })),
      }),
    });
    if (typeof draft.id !== "string") throw new Error("graph: no draft id");
    const base = `${refBase(text)}_mail`;
    await ctx.putValue(base, `Prepared mail from ${spaced(refBase(text))}`, JSON.stringify({ k: "outlook_new", id: draft.id, subject: subjectV.trim() }));
    await ctx.putValue(`${base}_to`, `Address of the prepared mail from ${spaced(refBase(text))}`, addresses.join(", "));
    return { stored: [], summary: "Prepared 1 mail in Outlook. It is not sent." };
  },
};

const send: ConnectorTool<{ reply: string }> = {
  name: "outlook.send",
  description: "Send a prepared Outlook reply. `reply`: the name from outlook.prepare_reply (session.outlook_mail_1_reply). The user must say Yes first.",
  kind: "send",
  sendWhat: "the prepared reply",
  input: z.strictObject({ reply: z.string().regex(/^session\.[a-z][a-z0-9_]{0,56}$/) }),
  // The approve card shows the address (from the vault, for the user only).
  recipient: (i) => `${i.reply}_to`,
  async run(ctx, { reply }) {
    const ref = await readRef(ctx, reply, "outlook_reply");
    if (!ref) return { stored: [], summary: "That is not a prepared Outlook reply. Use a name from outlook.prepare_reply." };
    await graph(ctx, `/me/messages/${seg(ref.id)}/send`, { method: "POST" });
    return { stored: [], summary: "Sent 1 mail." };
  },
};

const sendMail: ConnectorTool<{ mail: string }> = {
  name: "outlook.send_mail",
  description: "Send a prepared new Outlook mail. `mail`: the name from outlook.prepare_mail (session.x_mail). The user must say Yes first.",
  kind: "send",
  sendWhat: "the prepared mail",
  input: z.strictObject({ mail: z.string().regex(/^session\.[a-z][a-z0-9_]{0,56}$/) }),
  recipient: (i) => `${i.mail}_to`,
  async run(ctx, { mail }) {
    const ref = await readRef(ctx, mail, "outlook_new");
    if (!ref) return { stored: [], summary: "That is not a prepared Outlook mail. Use a name from outlook.prepare_mail." };
    await graph(ctx, `/me/messages/${seg(ref.id)}/send`, { method: "POST" });
    return { stored: [], summary: "Sent 1 mail." };
  },
};

registerTools("outlook", [
  listUnread as ConnectorTool, readMail as ConnectorTool, prepareReply as ConnectorTool, send as ConnectorTool, search as ConnectorTool,
  saveAttachments as ConnectorTool, calendar as ConnectorTool, prepareMail as ConnectorTool, sendMail as ConnectorTool,
]);
