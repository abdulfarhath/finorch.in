/**
 * D-162: the Microsoft Teams connector (work or school accounts; Teams has no personal-account API). New code:
 * REUSE.md has no Teams code in firm-os or vcfo-suite. Same Entra app as Outlook.
 *
 * Tools (R2/R3: inputs are value NAMES; the brain gets names and counts):
 *   teams.list_channels  read  channels of the teams the user is in -> session.teams_channel_1 … (+ _name)
 *   teams.list_chats     read  the user's newest chats -> session.teams_chat_1 … (+ _name)
 *   teams.post           send  posts a message (text from a value) to one channel or chat; only after the user's Yes
 *                              on the approve card (D-cc2), which shows where it goes ("To: Team / Channel")
 * A channel label is "Teams: <team> / <channel>" (team and channel names, like file names); a chat label is only
 * "Teams chat N", as a chat topic is often people's names (it is in the `_name` value, for the user's card only).
 */
import type { ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";
import { graph, graphJson, msProvider, plural, readRef, seg, TEAMS_ID_RE, zRef } from "./microsoft";

export const TEAMS_SCOPES = [
  "openid", "email", "offline_access", "User.Read",
  "Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Send", "Chat.ReadBasic", "ChatMessage.Send",
] as const;
/** How many teams are opened for their channels in one call. */
// shortcut: channels of the first 10 teams only — upgrade: a `team` input (a team ref from a teams.list_teams tool) to list one team's channels
export const MAX_TEAMS = 10;
const MAX_MESSAGE = 20_000;

registerProvider(msProvider("teams", "Microsoft Teams", TEAMS_SCOPES));

const clean = (s: string | undefined | null, n = 60) => (s ?? "").replace(/[\p{Cc}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, n);

const listChannels: ConnectorTool<{ max: number }> = {
  name: "teams.list_channels",
  description: "List the channels of the Microsoft Teams teams the user is in (first 10 teams). Max 1 to 50, default 20. Saves each as session.teams_channel_1, session.teams_channel_2 and so on; the label shows the team and channel name.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { max }) {
    const teams = await graphJson<{ value?: { id?: string; displayName?: string }[] }>(ctx, "/me/joinedTeams?$select=id,displayName");
    let n = 0;
    for (const t of (teams.value ?? []).slice(0, MAX_TEAMS)) {
      if (n >= max) break;
      if (typeof t.id !== "string" || !TEAMS_ID_RE.test(t.id)) continue;
      const ch = await graphJson<{ value?: { id?: string; displayName?: string }[] }>(ctx, `/teams/${seg(t.id)}/channels?$select=id,displayName`);
      for (const c of ch.value ?? []) {
        if (n >= max) break;
        if (typeof c.id !== "string" || !TEAMS_ID_RE.test(c.id)) continue;
        n++;
        const where = `${clean(t.displayName) || "team"} / ${clean(c.displayName) || "channel"}`;
        await ctx.putValue(`teams_channel_${n}`, `Teams: ${where}`, JSON.stringify({ k: "teams_channel", team: t.id, id: c.id }));
        await ctx.putValue(`teams_channel_${n}_name`, `Name of Teams channel ${n}`, where);
      }
    }
    return { stored: [], summary: n ? `Found ${plural(n, "channel", "channels")} in Teams.` : "No Teams channels found." };
  },
};

const listChats: ConnectorTool<{ max: number }> = {
  name: "teams.list_chats",
  description: "List the user's newest Microsoft Teams chats. Max 1 to 50, default 20. Saves each as session.teams_chat_1, session.teams_chat_2 and so on.",
  kind: "read",
  input: z.strictObject({ max: z.number().int().min(1).max(50).default(20) }),
  async run(ctx, { max }) {
    const j = await graphJson<{ value?: { id?: string; topic?: string | null; chatType?: string }[] }>(ctx, `/me/chats?$top=${max}&$select=id,topic,chatType`);
    let n = 0;
    for (const c of (j.value ?? []).slice(0, max)) {
      if (typeof c.id !== "string" || !TEAMS_ID_RE.test(c.id)) continue;
      n++;
      await ctx.putValue(`teams_chat_${n}`, `Teams chat ${n}`, JSON.stringify({ k: "teams_chat", id: c.id, type: c.chatType ?? "" }));
      await ctx.putValue(`teams_chat_${n}_name`, `Name of Teams chat ${n}`, clean(c.topic, 120) || `Teams ${c.chatType === "oneOnOne" ? "chat with one person" : "chat"}`);
    }
    return { stored: [], summary: n ? `Found ${plural(n, "chat", "chats")} in Teams.` : "No Teams chats found." };
  },
};

const post: ConnectorTool<{ to: string; text: string }> = {
  name: "teams.post",
  description: "Post a message in Microsoft Teams. `to`: a channel or chat name from teams.list_channels or teams.list_chats (session.teams_channel_1); `text`: the name of the value that holds the message. The user must say Yes first.",
  kind: "send",
  sendWhat: "the message",
  input: z.strictObject({ to: zRef, text: zRef }),
  recipient: (i) => `${i.to}_name`,
  async run(ctx, { to, text }) {
    const ref = await readRef(ctx, to, ["teams_channel", "teams_chat"], TEAMS_ID_RE);
    if (!ref) return { stored: [], summary: "That is not a Teams channel or chat. Use a name from teams.list_channels or teams.list_chats." };
    const body = await ctx.getValue?.(text);
    if (!body?.trim() || body.length > MAX_MESSAGE) return { stored: [], summary: "There is no message text in that value." };
    let path: string;
    if (ref.k === "teams_channel") {
      if (typeof ref.team !== "string" || !TEAMS_ID_RE.test(ref.team)) return { stored: [], summary: "That is not a Teams channel. Use a name from teams.list_channels." };
      path = `/teams/${seg(ref.team)}/channels/${seg(ref.id)}/messages`;
    } else {
      path = `/chats/${seg(ref.id)}/messages`;
    }
    await graph(ctx, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ body: { contentType: "text", content: body } }) });
    return { stored: [], summary: "Posted 1 message in Teams." };
  },
};

registerTools("teams", [listChannels as ConnectorTool, listChats as ConnectorTool, post as ConnectorTool]);
