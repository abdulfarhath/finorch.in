import { redirect } from "next/navigation";
import { z } from "zod";

/**
 * loop 4.3 (SPEC-2, brief §6 stage 1): Home (`/`) is the chat now. `/chat` only redirects there; a valid
 * `?session=<id>` is kept so old links still open the chat of that work session.
 */
export default async function ChatRedirect({ searchParams }: { searchParams: Promise<{ session?: string }> }): Promise<never> {
  const sp = z.uuid().safeParse((await searchParams).session);
  redirect(sp.success ? `/?session=${sp.data}` : "/");
}
