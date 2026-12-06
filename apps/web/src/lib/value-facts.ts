/**
 * Shortcut 288 (D-core2-1b1): which value names are a FACT about the user, read from the user's saved skills. The
 * tidy call at the end of a learning run marks each format 4 param `fact` (true: PAN, director name; false: a song, a
 * contact); `isProfileFact` reads that mark first and the word list only for a name no skill declares. Names and
 * flags only, never a value. Server only; takes the caller's RLS transaction.
 */
import { and, eq, skills, type Tx } from "@orchesh/db";
import { mergeFactFlags, type FactFlags } from "@orchesh/shared";
import { versionFiles } from "./skill-pages";

/** The flags of every param the user's live (approved) skills declare. A skill whose files fail the byte checks adds nothing. */
export async function declaredFactFlags(tx: Tx, userId: string): Promise<FactFlags> {
  const out = new Map<string, boolean>();
  const rows = await tx.select().from(skills).where(and(eq(skills.userId, userId), eq(skills.status, "approved")));
  for (const row of rows) {
    const files = await versionFiles(tx, row).catch(() => null);
    if (files) mergeFactFlags(out, files.recipe.params);
  }
  return out;
}
