"use client";

/**
 * The input bar (`#order`; M4 W5, owner 6 Dec 2026: "small, neat and simple, like WhatsApp"): one bar at the bottom of the
 * chat column: [+] | text | send. [+] opens a small panel with "attach file" and the agent picker ("agent: auto").
 * The text box starts at one line and grows to four. The `/` shortcut in AppFrame focuses #order.
 * Keys (`boxKey`): Enter gives the order, Shift+Enter is a new line, Esc leaves the box; Esc in the panel closes it.
 */
import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, useTransition } from "react";
import { Paperclip, Plus, SendHorizontal } from "lucide-react";
import { DECK_TERMS as T, TERMS, boxKey } from "@orchesh/shared";
import { giveOrder, uploadSession, type ChatResult } from "@/app/(app)/chat/actions";
import { fileNameOf, uploadToSession } from "./upload-client";
import { UploadChips, useUploads } from "./UploadChips";

export type OrderAgent = { id: string; name: string };
export type OrderBoxHandle = { fill: (text: string, agentId?: string) => void; focus: () => void };

type Props = {
  agents: OrderAgent[];
  /** Work session whose chat receives the order (chat page); none = the current chat. */
  sessionId?: string;
  /** M6 E4: the chat open on Home (`/?chat=<id>`); none = the newest chat. */
  chatId?: string;
  placeholder: string;
  /** Upload route for "attach file" (sessions stream); null shows the button disabled with a note. */
  uploadRoute: string | null;
  /** Called after the order is stored (the deck opens the chat; the chat refreshes). */
  onDone: (r: ChatResult) => void;
  /** M10 I7: told when an order starts and ends being sent (the chat shows a "thinking" line meanwhile). */
  onPending?: (pending: boolean) => void;
  /** Owner 6 Dec: the order text the moment Enter is pressed (the chat shows it as a bubble at once); null = it failed. */
  onSent?: (text: string | null) => void;
};

export const OrderBox = forwardRef<OrderBoxHandle, Props>(function OrderBox(
  { agents, sessionId, chatId, placeholder, uploadRoute, onDone, onPending, onSent },
  ref,
) {
  const [text, setText] = useState("");
  const [agentId, setAgentId] = useState("");
  const [status, setStatus] = useState("");
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => onPending?.(pending), [pending, onPending]);
  const box = useRef<HTMLTextAreaElement>(null);
  const more = useRef<HTMLDivElement>(null);
  const plus = useRef<HTMLButtonElement>(null);
  const hint = useId();
  const attachNote = useId();
  const agentSelectId = useId();
  const menuId = useId();

  useImperativeHandle(ref, () => ({
    fill(t, a) {
      setText(t);
      if (a !== undefined) setAgentId(a);
      box.current?.focus();
    },
    focus() {
      box.current?.focus();
    },
  }));

  // One line to four: the box takes the height of its text; CSS max-height stops it at four lines (then it scrolls).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`; // + the border (box-sizing: border-box)
  }, [text]);

  // The panel closes on a click outside it.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!more.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  const file = useRef<HTMLInputElement>(null);
  const { uploads, track, clear } = useUploads();

  /** Posts one file to the sessions upload route (into the open session, or the current chat's session). */
  async function attach(route: string, f: File) {
    setStatus(T.working);
    clear();
    const s = await uploadSession(sessionId ? { sessionId } : {});
    if (!s.sessionId) {
      setStatus(s.error ?? T.attachFailed);
      return;
    }
    const name = fileNameOf(f);
    const id = s.sessionId;
    const err = await track(f, (onProgress) => uploadToSession(route, id, name, f, onProgress));
    setStatus(err ? `${f.name}: ${err}` : `${f.name} (${name}): ${T.attached}`);
  }

  function submit(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (pending) return;
    if (!t) {
      setStatus(T.orderEmpty);
      box.current?.focus();
      return;
    }
    setStatus("");
    // Owner 6 Dec: the box empties at once and the order shows as sent; it comes back only if the server refuses it.
    setText("");
    onSent?.(t);
    start(async () => {
      const r = await giveOrder({ text: t, ...(agentId ? { agentId } : {}), ...(sessionId ? { sessionId } : {}), ...(chatId ? { chatId } : {}) });
      if (r.error) {
        setText((now) => now || t);
        onSent?.(null);
        setStatus(r.error);
        return;
      }
      onDone(r);
    });
  }

  const agentName = agents.find((a) => a.id === agentId)?.name;

  return (
    <form className="order-bar" onSubmit={submit} aria-label={TERMS.giveOrder}>
      <UploadChips uploads={uploads} />
      {agentName && <span className="order-agent">{T.agentPick(agentName)}</span>}
      <div className="order-bar__row">
        <div
          className="order-more"
          ref={more}
          onKeyDown={(e) => {
            if (e.key === "Escape" && open) {
              e.stopPropagation();
              setOpen(false);
              plus.current?.focus();
            }
          }}
        >
          <button
            ref={plus}
            type="button"
            className="order-round order-plus"
            aria-label={T.orderMore}
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((o) => !o)}
          >
            <Plus aria-hidden="true" size={20} />
          </button>
          <div id={menuId} className="order-menu" role="group" aria-label={T.orderMore} hidden={!open}>
            {uploadRoute ? (
              <>
                <input
                  ref={file}
                  type="file"
                  className="tpl-sr-only"
                  tabIndex={-1}
                  aria-hidden="true"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void attach(uploadRoute, f);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className="btn btn--ghost tpl-btn"
                  onClick={() => {
                    setOpen(false);
                    file.current?.click();
                  }}
                >
                  <Paperclip aria-hidden="true" size={14} />
                  {T.attachFile}
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn--ghost tpl-btn" disabled aria-describedby={attachNote}>
                  <Paperclip aria-hidden="true" size={14} />
                  {T.attachFile}
                </button>
                <span id={attachNote} className="tpl-sr-only">{T.attachSoon}</span>
              </>
            )}
            <label htmlFor={agentSelectId} className="order-menu__label">{T.agentLabel}</label>
            <select
              id={agentSelectId}
              className="select"
              value={agentId}
              onChange={(e) => setAgentId(e.target.value)}
            >
              <option value="">{T.agentAuto}</option>
              {agents.map((o) => (
                <option key={o.id} value={o.id}>{T.agentPick(o.name)}</option>
              ))}
            </select>
          </div>
        </div>
        <label htmlFor="order" className="tpl-sr-only">{TERMS.order}</label>
        <textarea
          id="order"
          ref={box}
          name="order"
          className="order-input"
          rows={1}
          maxLength={400}
          autoComplete="off"
          placeholder={placeholder}
          value={text}
          aria-describedby={hint}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            const act = boxKey({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing });
            if (act === "send") submit(e);
            else if (act === "blur") e.currentTarget.blur();
          }}
        />
        <p id={hint} className="tpl-sr-only">{T.orderHint}</p>
        <button type="submit" className="order-round order-send" aria-label={TERMS.giveOrder} disabled={pending} aria-busy={pending}>
          <SendHorizontal aria-hidden="true" size={18} />
        </button>
      </div>
      <p role="status" aria-live="polite" className="small muted order-status">{status}</p>
    </form>
  );
});
