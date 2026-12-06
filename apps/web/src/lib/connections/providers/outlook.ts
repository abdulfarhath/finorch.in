/**
 * D-162: the Outlook connector (Microsoft 365 and outlook.com mail through Microsoft Graph v1.0). Our own fetch calls
 * to the official API; no third-party code.
 *
 * Tools (R2/R3: inputs are value NAMES only; what a tool reads goes to the vault; summaries are counts):
 *   outlook.list_unread    read     the newest unread inbox mails -> session.outlook_mail_1 … _N
 *   outlook.read           read     one mail in full -> session.<mail>_text (a long one becomes a session file)
 *   outlook.prepare_reply  prepare  a reply in the user's own mailbox (not sent) -> session.<mail>_reply (+ _reply_to)
 *   outlook.send           send     sends a prepared reply; only after the user's Yes on the approve card (D-cc2)
 */
import type { ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { graph, graphJson, msProvider, plural, readRef, refBase, seg, spaced, zRef } from "./microsoft";

export const OUTLOOK_SCOPES = ["openid", "email", "offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send"] as const;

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
    const mails = (j.value ?? []).slice(0, max);
    let n = 0;
    for (const m of mails) {
      if (typeof m.id !== "string") continue;
      n++;
      await ctx.putValue(`outlook_mail_${n}`, `Unread mail ${n} (Outlook)`, JSON.stringify({
        k: "outlook_mail", id: m.id, from: who(m.from), subject: m.subject ?? "", received: m.receivedDateTime ?? "",
        preview: m.bodyPreview ?? "", attachments: !!m.hasAttachments,
      }));
    }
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
    if (!ref) return { stored: [], summary: "That is not an Outlook mail. Use a name from outlook.list_unread." };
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
    if (!ref) return { stored: [], summary: "That is not an Outlook mail. Use a name from outlook.list_unread." };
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
    await ctx.putValue(`${base}_reply`, `Prepared reply to ${spaced(base)}`, JSON.stringify({ k: "outlook_reply", id: reply.id, subject: reply.subject ?? "" }));
    const to = (reply.toRecipients ?? []).map(addr).filter(Boolean).join(", ");
    if (to) await ctx.putValue(`${base}_reply_to`, `Address of the reply to ${spaced(base)}`, to);
    return { stored: [], summary: "Prepared 1 reply in Outlook. It is not sent." };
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

registerTools("outlook", [listUnread as ConnectorTool, readMail as ConnectorTool, prepareReply as ConnectorTool, send as ConnectorTool]);
