/**
 * Page signatures and the static text set (docs/03 §4, A-18). page_signatures is a global table: the app role
 * reads it, the jobs role writes it (A-16). Only FNV hashes of free text are handled here, never the text.
 * A hash becomes static for a page signature once seen there for STATIC_MIN_SESSIONS distinct work sessions (docs/03 V2),
 * unless it equals a hash of one of the reporting session's values.
 */
import { createHmac } from "node:crypto";
import { and, eq, inArray, ne, pageSessions, pageSignatures, pageTextHashes, sql } from "@orchesh/db";
import type { Snapshot } from "@orchesh/snapshot";
import { dbFor } from "../db";

/** docs/03 V2: "seen identically on pages of ≥ 2 different clients" (v3: work sessions). */
export const STATIC_MIN_SESSIONS = 2;
const SET_MAX = 20_000; // CONTRACT.md: staticSet ≤ 20000
const CANDIDATES_MAX = 20_000;

/** Candidates expire unless promoted first (privacy: drop what never became static). */
const CANDIDATE_DAYS = 90;

/**
 * Stored candidate key: HMAC of (page signature, text hash) under a key derived from RUN_JWT_SECRET. A bare FNV hash
 * of a short echoed value (a TRN, a name) could be matched by guessing; the stored key cannot without the server key.
 */
function candidateKey(sig: string, hash: string): string {
  const secret = process.env.RUN_JWT_SECRET;
  if (!secret) throw new Error("RUN_JWT_SECRET is not set (see .env.example)");
  const k = createHmac("sha256", secret).update("orchesh page_text_hashes v1").digest();
  return createHmac("sha256", k).update(`${sig}:${hash}`).digest("hex").slice(0, 32);
}

/**
 * Records one snapshot's page for one work session: upserts the signature, counts its free-text hashes, promotes hashes.
 * Counts live in page_sessions / page_text_hashes (jobs role), so a restart or a second process keeps them.
 * `release` is true when the signature is new on a URL path that already had another signature (portal release, docs/04 §3).
 */
export async function notePage(sessionId: string, snap: Snapshot, valueHashes: ReadonlySet<string>): Promise<{ release: boolean; set: string[] }> {
  const jobs = dbFor("JOBS_DATABASE_URL");
  const sig = snap.page_sig;
  const [row] = await jobs.insert(pageSignatures).values({ sig, urlPattern: snap.url_path })
    .onConflictDoUpdate({ target: pageSignatures.sig, set: { lastSeen: new Date() } })
    .returning({ inserted: sql<boolean>`(xmax = 0)`, set: pageSignatures.staticTextSet, sessionCount: pageSignatures.sessionCount });
  if (!row) return { release: false, set: [] };

  let release = false;
  if (row.inserted) {
    const [other] = await jobs.select({ id: pageSignatures.id }).from(pageSignatures)
      .where(and(eq(pageSignatures.urlPattern, snap.url_path), ne(pageSignatures.sig, sig))).limit(1);
    release = !!other;
  }

  const seen = await jobs.insert(pageSessions).values({ sig, sessionId }).onConflictDoNothing().returning({ id: pageSessions.id });
  const newSession = seen.length > 0;

  const have = new Set(row.set);
  const byKey = new Map<string, string>();
  for (const h of snap.text_hashes) if (!have.has(h) && !valueHashes.has(h)) byKey.set(candidateKey(sig, h), h);
  const promote: string[] = [];
  if (byKey.size) {
    const [n] = await jobs.select({ n: sql<number>`count(*)::int` }).from(pageTextHashes).where(eq(pageTextHashes.sig, sig));
    const keys = [...byKey.keys()];
    const room = (n?.n ?? 0) < CANDIDATES_MAX; // full: only hashes another session already reported are counted
    // unnest: one statement for up to 20000 hashes (bind parameters are capped at 65535).
    await jobs.execute(sql`
      insert into ${pageTextHashes} (id, sig, hash, session_id, delete_after)
      select gen_random_uuid(), ${sig}, k, ${sessionId}::uuid, now() + make_interval(days => ${CANDIDATE_DAYS})
      from unnest(${sql.param(keys)}::text[]) as k
      where ${room} or exists (select 1 from ${pageTextHashes} p where p.sig = ${sig} and p.hash = k)
      on conflict (sig, hash, session_id) do nothing`);
    const hits = await jobs.select({ hash: pageTextHashes.hash }).from(pageTextHashes)
      .where(and(eq(pageTextHashes.sig, sig), inArray(pageTextHashes.hash, keys)))
      .groupBy(pageTextHashes.hash).having(sql`count(distinct ${pageTextHashes.sessionId}) >= ${STATIC_MIN_SESSIONS}`);
    for (const { hash } of hits) promote.push(byKey.get(hash)!);
    if (hits.length) await jobs.delete(pageTextHashes).where(and(eq(pageTextHashes.sig, sig), inArray(pageTextHashes.hash, hits.map((x) => x.hash))));
  }
  if (promote.length || (newSession && !row.inserted)) {
    // shortcut: read-merge-write of the jsonb set (a concurrent promotion on the same signature can be lost; it is re-learnt) — upgrade: jsonb union in one UPDATE
    await jobs.update(pageSignatures).set({
      staticTextSet: [...row.set, ...promote].slice(0, SET_MAX), // A-18: hashes only
      sessionCount: newSession && !row.inserted ? row.sessionCount + 1 : row.sessionCount,
    }).where(eq(pageSignatures.sig, sig));
  }
  return { release, set: [...row.set, ...promote].slice(0, SET_MAX) };
}

/**
 * The static text set of a page signature when it has grown past `have` entries, else null. The set only grows
 * (another session's run promotes text), so the length is a cheap change check on every snapshot.
 */
export async function staticSetIfGrown(sig: string, have: number): Promise<string[] | null> {
  const [row] = await dbFor("JOBS_DATABASE_URL").select({ set: pageSignatures.staticTextSet }).from(pageSignatures)
    .where(and(eq(pageSignatures.sig, sig), sql`jsonb_array_length(${pageSignatures.staticTextSet}) > ${have}`)).limit(1);
  return row ? row.set.slice(0, SET_MAX) : null;
}
