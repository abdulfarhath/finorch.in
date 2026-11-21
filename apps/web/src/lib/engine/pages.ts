/**
 * Page signatures and the static text set (docs/03 §4, A-18). page_signatures is a global table: the app role
 * reads it, the jobs role writes it (A-16). Only FNV hashes of free text are handled here, never the text.
 * A hash becomes static for a page signature once seen there for STATIC_MIN_CLIENTS distinct clients (docs/03 V2),
 * unless it equals a hash of one of the reporting client's profile values.
 */
import { and, eq, ne, pageSignatures, sql } from "@orchesh/db";
import type { Snapshot } from "@orchesh/snapshot";
import { dbFor } from "../db";

/** docs/03 V2: "seen identically on pages of ≥ 2 different clients". */
export const STATIC_MIN_CLIENTS = 2;
const SET_MAX = 20_000; // CONTRACT.md: staticSet ≤ 20000
const CANDIDATES_MAX = 20_000;
const SIGS_MAX = 2_000;

// shortcut: candidate hash -> client counts live in process memory (lost on restart, one process) — upgrade: a page_text_hashes(sig, hash, client_id) table written by the jobs role
const g = globalThis as unknown as { orcheshStaticCounts?: Map<string, { clients: Set<string>; hashes: Map<string, Set<string>> }> };
const counts = (g.orcheshStaticCounts ??= new Map());

/**
 * Records one snapshot's page for one client: upserts the signature, counts its free-text hashes, promotes hashes.
 * `release` is true when the signature is new on a URL path that already had another signature (portal release, docs/04 §3).
 */
export async function notePage(clientId: string, snap: Snapshot, valueHashes: ReadonlySet<string>): Promise<{ release: boolean; set: string[] }> {
  const jobs = dbFor("JOBS_DATABASE_URL");
  const [row] = await jobs.insert(pageSignatures).values({ sig: snap.page_sig, urlPattern: snap.url_path })
    .onConflictDoUpdate({ target: pageSignatures.sig, set: { lastSeen: new Date() } })
    .returning({ inserted: sql<boolean>`(xmax = 0)`, set: pageSignatures.staticTextSet, clientCount: pageSignatures.clientCount });
  if (!row) return { release: false, set: [] };

  let release = false;
  if (row.inserted) {
    const [other] = await jobs.select({ id: pageSignatures.id }).from(pageSignatures)
      .where(and(eq(pageSignatures.urlPattern, snap.url_path), ne(pageSignatures.sig, snap.page_sig))).limit(1);
    release = !!other;
  }

  if (counts.size >= SIGS_MAX && !counts.has(snap.page_sig)) counts.clear();
  let page = counts.get(snap.page_sig);
  if (!page) counts.set(snap.page_sig, (page = { clients: new Set(), hashes: new Map() }));
  const newClient = !page.clients.has(clientId);
  page.clients.add(clientId);

  const have = new Set(row.set);
  const promote: string[] = [];
  for (const h of snap.text_hashes) {
    if (have.has(h) || valueHashes.has(h)) continue;
    let seen = page.hashes.get(h);
    if (!seen) {
      if (page.hashes.size >= CANDIDATES_MAX) continue;
      page.hashes.set(h, (seen = new Set()));
    }
    seen.add(clientId);
    if (seen.size >= STATIC_MIN_CLIENTS) {
      promote.push(h);
      page.hashes.delete(h);
    }
  }
  if (promote.length || (newClient && !row.inserted)) {
    // shortcut: read-merge-write of the jsonb set (a concurrent promotion on the same signature can be lost; it is re-learnt) — upgrade: jsonb union in one UPDATE
    await jobs.update(pageSignatures).set({
      staticTextSet: [...row.set, ...promote].slice(0, SET_MAX), // A-18: hashes only
      clientCount: newClient && !row.inserted ? row.clientCount + 1 : row.clientCount,
    }).where(eq(pageSignatures.sig, snap.page_sig));
  }
  return { release, set: [...row.set, ...promote].slice(0, SET_MAX) };
}

/**
 * The static text set of a page signature when it has grown past `have` entries, else null. The set only grows
 * (another client's run promotes text), so the length is a cheap change check on every snapshot.
 */
export async function staticSetIfGrown(sig: string, have: number): Promise<string[] | null> {
  const [row] = await dbFor("JOBS_DATABASE_URL").select({ set: pageSignatures.staticTextSet }).from(pageSignatures)
    .where(and(eq(pageSignatures.sig, sig), sql`jsonb_array_length(${pageSignatures.staticTextSet}) > ${have}`)).limit(1);
  return row ? row.set.slice(0, SET_MAX) : null;
}
