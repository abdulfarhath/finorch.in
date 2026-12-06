/**
 * S3 (SPEC-5 §7, CORE2-0 bench): `revalidatePath` for server actions that also run outside a Next request (the
 * scenario bench calls the chat actions directly). Outside a request Next throws the invariant "static generation
 * store missing"; only that one error is ignored here. Inside a request this is `revalidatePath`, unchanged.
 */
import { revalidatePath } from "next/cache";

const NO_STORE = /static generation store missing/i;

export function revalidate(path: string, type?: "layout" | "page"): void {
  try {
    revalidatePath(path, type);
  } catch (e) {
    if (!(e instanceof Error && NO_STORE.test(e.message))) throw e;
  }
}
