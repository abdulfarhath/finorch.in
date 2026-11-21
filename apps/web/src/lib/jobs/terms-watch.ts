/**
 * Terms watch (B9.1, docs/11 §4). For each confirmed rule with a terms hash that was not checked for one interval,
 * re-fetch its terms page with the same fetcher as B7.7 (same government-portal and private-address refusal) and
 * set review_needed when the text hash changed. The allowlist already drops review_needed rules (A-36), so runs on
 * that site go back to the human until the user checks the site again.
 *
 * `updated_at` doubles as "last checked": every check touches it, so a restart does not re-fetch everything.
 * Discovery runs on the jobs pool; each change is written as the rule's owner on the app role (RLS), because the
 * chat helpers find "the user's chat" through RLS.
 */
import { and, eq, isNotNull, lt, rules, withUser, type Db } from "@orchesh/db";
import { zCard } from "@orchesh/shared";
import { auditAs } from "../audit";
import { appDb } from "../db";
import { fetchTerms, LegalityError, unpackTermsHash } from "../legality";
import { appendCard } from "../orchestrator-chat";

type Check = "same" | "changed" | "skip";

export async function termsWatchJob(jobs: Db, intervalMs: number): Promise<string> {
  const due = await jobs
    .select({ id: rules.id, userId: rules.userId, domain: rules.domain, action: rules.action, termsHash: rules.termsHash })
    .from(rules)
    .where(and(
      isNotNull(rules.approvedAt), isNotNull(rules.termsHash), eq(rules.reviewNeeded, false),
      lt(rules.updatedAt, new Date(Date.now() - intervalMs)),
    ));

  // One fetch per (page, site) per run, shared by every rule and user that cites it.
  const fetched = new Map<string, Promise<string | LegalityError>>();
  const counts: Record<Check, number> = { same: 0, changed: 0, skip: 0 };

  for (const r of due) {
    const t = unpackTermsHash(r.termsHash);
    let check: Check;
    if (!t) {
      check = "changed"; // unreadable stored hash: fail closed, the user checks the site again
    } else {
      const key = `${t.url} ${r.domain}`;
      if (!fetched.has(key)) {
        fetched.set(key, fetchTerms(t.url, r.domain).then((f) => f.hash, (e: unknown) => {
          if (e instanceof LegalityError) return e;
          throw e;
        }));
      }
      const res = await fetched.get(key)!;
      // Unreachable now → try next run. Any other refusal (404, moved to another site, not text) → changed.
      check = res instanceof LegalityError ? (res.transient ? "skip" : "changed") : res === t.hash ? "same" : "changed";
    }
    counts[check]++;
    if (check === "skip") continue;

    await withUser(appDb(), r.userId, async (tx) => {
      // Guard: only the rule as it was read (a new check by the user in between wins).
      const [row] = await tx.update(rules)
        .set({ reviewNeeded: check === "changed" })
        .where(and(eq(rules.id, r.id), eq(rules.termsHash, r.termsHash!), eq(rules.reviewNeeded, false), isNotNull(rules.approvedAt)))
        .returning({ id: rules.id });
      if (!row || check === "same") return;
      await auditAs(tx, { userId: r.userId, actor: "system" }, "rule.review_needed", r.id, `${r.domain} · ${r.action} · terms changed`);
      await appendCard(tx, r.userId, "assistant", {
        card: zCard.enum.text,
        text: `Terms of ${r.domain} changed or could not be read. Orchesh will not act there until you check the site again (Settings → Site rules).`,
      });
    });
  }
  return `checked ${due.length} rules: ${counts.same} same, ${counts.changed} changed, ${counts.skip} unreachable`;
}
