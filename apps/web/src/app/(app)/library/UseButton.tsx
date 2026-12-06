"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { PAGES_TERMS as T } from "@orchesh/shared";
import { newChat } from "@/app/(app)/chat/actions";

/** Opens a new chat, then Home fills the order box with the library order (`?fill=`, a fixed template, no user data). */
export function UseButton({ order, label }: { order: string; label: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn btn--secondary btn--sm"
      aria-label={label}
      disabled={pending}
      aria-busy={pending}
      onClick={() => start(async () => {
        const r = await newChat({});
        if (r.error) return;
        router.push(order ? `/?fill=${encodeURIComponent(order)}` : "/");
        router.refresh();
      })}
    >
      {T.use}
    </button>
  );
}
