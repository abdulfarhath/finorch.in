"use client";

import { useContext, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { newChat } from "@/app/(app)/chat/actions";
import { ShellChatsContext } from "./chats-context";
import { ChatHeaderIconsView } from "./ChatHeaderIconsView";
import { escapeIsOurs, focusLeft } from "./shell-rules";

/**
 * D-165 / U4: the chat header's two icons (ChatHeaderIconsView). New chat (M6 E1, the server action `newChat`): the
 * chat open now (`chatId`) drops its open site question, a new empty chat opens on home with the cursor in the order
 * box. Previous chats: a popover; Escape, a click outside, a pick or focus leaving it closes it (Escape puts focus back
 * on the button).
 */
export function ChatHeaderIcons({ chatId }: { chatId?: string }) {
  const chats = useContext(ShellChatsContext);
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const popId = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // D-rev18: not an Esc another control used, and only with focus in the popover or on its button
      if (!escapeIsOurs(e, document.activeElement, [btn.current, box.current])) return;
      e.preventDefault();
      setOpen(false);
      btn.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!box.current?.contains(t) && !btn.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div onBlur={(e) => { if (open && focusLeft(e.currentTarget, e.relatedTarget)) setOpen(false); }}>
      <ChatHeaderIconsView
        open={open}
        pending={pending}
        chats={chats}
        current={chatId}
        popId={popId}
        btnRef={btn}
        boxRef={box}
        onToggle={() => setOpen((o) => !o)}
        onPick={() => setOpen(false)}
        onNew={() => start(async () => {
          const r = await newChat(chatId ? { chatId } : {});
          if (r.error) return;
          router.push("/");
          router.refresh();
          requestAnimationFrame(() => document.getElementById("order")?.focus());
        })}
      />
    </div>
  );
}
