/**
 * CORE2-0 bench: the scripted user. Everything goes through the REAL server actions of the chat page
 * (app/(app)/chat/actions.ts: giveOrder, runAction, newChat) as the signed-in owner (S2), and every `start` the app
 * would send to the extension goes to the fake extension. Page work the user does by hand (the captcha, pressing a
 * site's own button) happens in the fake browser; the side panel's "i did it, continue" is `pressContinue()`.
 * Each call waits for `world.idle()`, so a scenario reads a settled world.
 */
import { withUser } from "@orchesh/db";
import { giveOrder, newChat, runAction, type ChatResult } from "@/app/(app)/chat/actions";
import { appDb } from "@/lib/db";
import { saveProfileValues } from "@/lib/sessions";
import { tick } from "./browser";
import type { World } from "./world";

type Card = { t: string; data: Record<string, unknown> };
type Button = { label: string; action: Record<string, unknown> };

export class Human {
  chatId: string | undefined;
  /** Every reply the server actions gave, in order. */
  readonly results: { what: string; r: ChatResult | { chatId?: string; error?: string } }[] = [];
  /** Clock ticks of the user's own go-aheads for a Send / Submit: [Yes] on a card, or a press of the site's button. */
  readonly goAheads: number[] = [];
  /** D-rev21: the user's [use this tab] presses (run id, time): the user moves the run's pin (I4 allows that only). */
  readonly rePins: { runId: string; at: number }[] = [];
  /** Every text the user said in a chat (the invariants strip the user's own words from model requests, I9). */
  readonly said: string[] = [];
  /** Every extension start reply. */
  readonly starts: { run_id: string; reply: unknown }[] = [];

  constructor(private readonly w: World) {}

  private async after(what: string, r: ChatResult): Promise<ChatResult> {
    this.results.push({ what, r });
    if (r.chatId) this.chatId = r.chatId;
    if (r.start) {
      const reply = await this.w.ext.start(r.start);
      this.starts.push({ run_id: r.start.run_id, reply });
    }
    await this.w.idle();
    return r;
  }

  /** Types a message in the order box of the open chat (or `chatId`) and presses Enter. */
  async say(text: string, o: { chatId?: string } = {}): Promise<ChatResult> {
    const chatId = o.chatId ?? this.chatId;
    this.said.push(text);
    const r = await this.w.as(() => giveOrder({ text, ...(chatId ? { chatId } : {}) }));
    return this.after(`say ${text}`, r);
  }

  /** The new chat button. The new chat becomes the open one. */
  async newChat(): Promise<string> {
    const r = await this.w.as(() => newChat(this.chatId ? { chatId: this.chatId } : {}));
    this.results.push({ what: "new chat", r });
    if (!r.chatId) throw new Error(`bench: new chat failed: ${r.error ?? "no id"}`);
    this.chatId = r.chatId;
    await this.w.idle();
    return r.chatId;
  }

  /** Opens another chat (the chat list). */
  open(chatId: string): void {
    this.chatId = chatId;
  }

  /** The cards of the open chat (or `chatId`), oldest first. */
  async cards(chatId = this.chatId): Promise<Card[]> {
    if (!chatId) return [];
    return (await this.w.chatMessages(chatId)).map((m) => m.card);
  }

  /** The messages of the open chat (or `chatId`) with their role, oldest first. */
  async messages(chatId = this.chatId): Promise<{ role: string; card: Card }[]> {
    if (!chatId) return [];
    return (await this.w.chatMessages(chatId)).map((m) => ({ role: m.role, card: m.card }));
  }

  /** The newest button with this label in the chat, or undefined. */
  async button(label: string | RegExp, chatId = this.chatId): Promise<Button | undefined> {
    const cards = await this.cards(chatId);
    for (let i = cards.length - 1; i >= 0; i--) {
      const bs = (cards[i]!.data.buttons ?? []) as Button[];
      const b = bs.find((x) => (typeof label === "string" ? x.label === label : label.test(x.label)));
      if (b) return b;
    }
    return undefined;
  }

  /** Presses a card button (the newest one with this label), with its card's message id (as Chat.tsx sends it). */
  async click(label: string | RegExp, o: { chatId?: string } = {}): Promise<ChatResult> {
    const chatId = o.chatId ?? this.chatId;
    const msgs = chatId ? await this.w.chatMessages(chatId) : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const b = ((msgs[i]!.card.data.buttons ?? []) as Button[]).find((x) => (typeof label === "string" ? x.label === label : label.test(x.label)));
      if (b) return this.action(b.action, chatId, msgs[i]!.id);
    }
    throw new Error(`bench: no button "${String(label)}" in the chat`);
  }

  /** Any card action (what a card's button sends); `messageId`: the card's message (a press of a real card). */
  async action(action: Record<string, unknown>, chatId = this.chatId, messageId?: string): Promise<ChatResult> {
    if (action.type === "use_tab") this.rePins.push({ runId: String(action.runId), at: tick() });
    const r = await this.w.as(() => runAction(action, { ...(chatId ? { chatId } : {}), ...(messageId ? { messageId } : {}) }));
    return this.after(`action ${String(action.type)}`, r);
  }

  /**
   * The go-ahead on the newest stop card: panel spec 3 + 4, the open approval card's own button ("Submit form", "Send", "File it")
   * or the draft card's Send (its words as shown); else [Yes] on the newest "Click Send?" card (a loop's [Yes, N] card).
   */
  async yes(o: { chatId?: string } = {}): Promise<ChatResult> {
    this.goAheads.push(tick());
    const card = await this.gateCard(o.chatId);
    if (card) return this.action(card.press, o.chatId ?? this.chatId, card.messageId);
    return this.click("Yes", o);
  }

  /**
   * Is a go-ahead asked? Panel spec 3 + 4: the open approval / draft card's primary button; else a [Yes] / [Yes, N] button (a loop's
   * card, a run's other questions). Undefined: nothing to press.
   */
  async approveAsk(chatId = this.chatId): Promise<Button | undefined> {
    const card = await this.gateCard(chatId);
    if (card) return ((card.data.buttons ?? []) as Button[]).find((b) => b.action === card.press);
    return this.button(/^Yes/, chatId);
  }

  /** The newest OPEN approval or draft card (panel spec 3 + 4) and what its primary button sends; undefined: none open. */
  async gateCard(chatId = this.chatId): Promise<{ messageId: string; kind: "approval" | "draft"; press: Record<string, unknown>; data: Record<string, unknown> } | undefined> {
    const msgs = chatId ? await this.w.chatMessages(chatId) : [];
    for (let i = msgs.length - 1; i >= 0; i--) {
      const d = msgs[i]!.card.data as Record<string, unknown> & { approval?: { state: string }; draft?: { state: string } };
      const part = d.approval ?? d.draft;
      if (!part) continue;
      if (part.state !== "open") return undefined;
      const b = ((d.buttons ?? []) as Button[]).find((x) => x.action.type === "approve_click" || x.action.type === "draft_send");
      return b ? { messageId: msgs[i]!.id, kind: d.draft ? "draft" : "approval", press: b.action, data: d } : undefined;
    }
    return undefined;
  }

  /** The newest missing_data card's values (save and continue). */
  async answer(values: Record<string, string>, o: { chatId?: string; keep?: boolean } = {}): Promise<ChatResult> {
    const chatId = o.chatId ?? this.chatId;
    const card = [...(await this.cards(chatId))].reverse().find((c) => c.t === "missing_data");
    if (!card) throw new Error("bench: no missing_data card to answer");
    const runId = card.data.runId as string | undefined;
    return this.action({
      type: "missing_data_submit", ...(runId ? { runId } : {}), values: Object.entries(values).map(([key, value]) => ({ key, value })), fileKeys: [],
      ...(o.keep !== undefined ? { keep: o.keep } : {}),
    }, chatId);
  }

  /** [Save] on the newest result card (the name field as filled by the app, or `name`). */
  async save(name?: string, o: { chatId?: string } = {}): Promise<ChatResult> {
    const chatId = o.chatId ?? this.chatId;
    const card = [...(await this.cards(chatId))].reverse().find((c) => c.data.save);
    if (!card) throw new Error("bench: no result card with [Save]");
    const s = card.data.save as { draftSkillId: string; name: string; agentId?: string };
    const n = (name ?? s.name).slice(0, 40);
    return this.action({ type: "subagent_save", draftSkillId: s.draftSkillId, name: n, place: s.agentId ? { kind: "agent", agentId: s.agentId } : { kind: "new", name: n } }, chatId);
  }

  /** "i did it, continue" in the side panel. */
  async pressContinue(): Promise<void> {
    await this.w.ext.pressContinue();
    await this.w.idle();
  }

  /** The user types into a page field by hand (the captcha). */
  async typeInPage(selector: string, text: string): Promise<void> {
    const tab = this.w.ext.tab;
    if (!tab) throw new Error("bench: the run has no tab");
    const el = tab.document.querySelector<HTMLInputElement>(selector);
    if (!el) throw new Error(`bench: no ${selector} on ${tab.url}`);
    el.value = text;
    el.dispatchEvent(new tab.window.Event("input", { bubbles: true }));
    el.dispatchEvent(new tab.window.Event("change", { bubbles: true }));
  }

  /** The user ticks a page checkbox by hand (a declaration box). */
  async tick(selector: string): Promise<void> {
    const tab = this.w.ext.tab;
    const el = tab?.document.querySelector<HTMLInputElement>(selector);
    if (!tab || !el) throw new Error(`bench: no ${selector} in the run tab`);
    el.checked = true;
    el.dispatchEvent(new tab.window.Event("change", { bubbles: true }));
    await tab.settle();
  }

  /** The user presses a site's own button by hand (the page's Sign in, Send). */
  async pressInPage(selector: string): Promise<void> {
    const tab = this.w.ext.tab;
    if (!tab) throw new Error("bench: the run has no tab");
    const el = tab.document.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`bench: no ${selector} on ${tab.url}`);
    this.goAheads.push(tick());
    el.click();
    await tab.settle();
  }

  /**
   * Values the user keeps in their profile (CORE2-1: profile_values, the user's own write path saveProfileValues, as
   * settings / a profile card use; canary-like test values only). A run reads them after its own values (V-3).
   */
  async setValues(values: Record<string, { value: string; label: string }>): Promise<void> {
    await withUser(appDb(), this.w.user.id, async (tx) => {
      const r = await saveProfileValues(tx, { id: this.w.user.id }, values);
      if (r.errors.length) throw new Error(`bench: profile values refused: ${r.errors.map((e) => `${e.key} ${e.error}`).join(", ")}`);
    });
    await this.w.idle();
  }
}
