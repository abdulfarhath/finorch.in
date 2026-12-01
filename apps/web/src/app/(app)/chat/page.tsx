import { redirect } from "next/navigation";

/**
 * loop 4.3 (SPEC-2, brief §6 stage 1): Home (`/`) is the chat now. `/chat` only redirects there. Since loop 11.2
 * (one hidden default session per user) an old `?session=<id>` is dropped: Home has no session in its address.
 */
export default function ChatRedirect(): never {
  redirect("/");
}
