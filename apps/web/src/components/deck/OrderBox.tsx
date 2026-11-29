"use client";

/**
 * The order box (`#order`, Main.html / Commander.html): textarea, "officer: auto" picker, "attach file", give order.
 * The `/` shortcut in AppFrame focuses #order. Keys (`boxKey`): Enter gives the order, Shift+Enter is a new line, Esc leaves the box.
 */
import { forwardRef, useId, useImperativeHandle, useRef, useState, useTransition } from "react";
import { DECK_TERMS as T, TERMS, boxKey } from "@orchesh/shared";
import { giveOrder, uploadSession, type ChatResult } from "@/app/(app)/chat/actions";
import { fileNameOf, uploadToSession } from "./upload-client";
import { UploadChips, useUploads } from "./UploadChips";

export type OrderOfficer = { id: string; name: string };
export type OrderBoxHandle = { fill: (text: string, agentId?: string) => void };

type Props = {
  officers: OrderOfficer[];
  /** Work session whose chat receives the order (chat page); none = the current chat. */
  sessionId?: string;
  placeholder: string;
  /** Upload route for "attach file" (sessions stream); null shows the button disabled with a note. */
  uploadRoute: string | null;
  /** Called after the order is stored (the deck opens the chat; the chat refreshes). */
  onDone: (r: ChatResult) => void;
};

export const OrderBox = forwardRef<OrderBoxHandle, Props>(function OrderBox(
  { officers, sessionId, placeholder, uploadRoute, onDone },
  ref,
) {
  const [text, setText] = useState("");
  const [agentId, setAgentId] = useState("");
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const hint = useId();
  const attachNote = useId();
  const officerId = useId();

  useImperativeHandle(ref, () => ({
    fill(t, a) {
      setText(t);
      if (a !== undefined) setAgentId(a);
      box.current?.focus();
    },
  }));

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
    start(async () => {
      const r = await giveOrder({ text: t, ...(agentId ? { agentId } : {}), ...(sessionId ? { sessionId } : {}) });
      if (r.error) {
        setStatus(r.error);
        return;
      }
      setText("");
      onDone(r);
    });
  }

  return (
    <form className="well order" onSubmit={submit} aria-label={TERMS.giveOrder}>
      <label htmlFor="order">{TERMS.order}</label>
      <textarea
        id="order"
        ref={box}
        name="order"
        rows={2}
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
      <div className="order-actions">
        <label htmlFor={officerId} className="tpl-sr-only">{T.officerLabel}</label>
        <select
          id={officerId}
          className="btn btn--secondary btn--sm"
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
        >
          <option value="">{T.officerAuto}</option>
          {officers.map((o) => (
            <option key={o.id} value={o.id}>{T.officerPick(o.name)}</option>
          ))}
        </select>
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
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => file.current?.click()}>
              {T.attachFile}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--secondary btn--sm" disabled aria-describedby={attachNote}>
              {T.attachFile}
            </button>
            <span id={attachNote} className="tpl-sr-only">{T.attachSoon}</span>
          </>
        )}
        <button type="submit" className="btn btn--primary" disabled={pending} aria-busy={pending}>
          {pending ? T.working : TERMS.giveOrder}
        </button>
      </div>
      <UploadChips uploads={uploads} />
      <p role="status" aria-live="polite" className="small muted">{status}</p>
    </form>
  );
});
