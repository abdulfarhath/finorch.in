/**
 * D-cloudrun6: "Stay signed in on the live browser", per site, default OFF. Nothing is kept for a site the user did not turn on.
 * For a site that is on, the cookies of that site (and its subdomains) are read from the live browser when its task stops and set
 * again before the next task starts. At rest they are sealed with the vault key (envelope encryption, packages/vault), with the
 * user and the site in the additional data, so a blob moved to another user or site does not open.
 * Where they are kept is a BlobStore (S3 with SSE-KMS in production; tests use an in-memory one: no cloud call).
 */
import { createHash } from "node:crypto";
import { type LinkCookie, zLinkCookie } from "@orchesh/shared";
import type { BlobStore, KeyProvider } from "@orchesh/vault";
import { encrypt, decryptField } from "@orchesh/vault";

/** At most this many sites per user. */
export const KEEP_SITES_MAX = 20;

/** A site as the user typed it ("https://www.portal.example/login" -> "portal.example"), or null when it is not a public host. */
export function siteOf(raw: string): string | null {
  const t = raw.trim().toLowerCase();
  if (!t || t.length > 253) return null;
  let host: string;
  try {
    host = new URL(/^[a-z]+:\/\//.test(t) ? t : `https://${t}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").replace(/\.$/, "");
  if (!/^[a-z0-9.-]{1,253}$/.test(host) || !host.includes(".") || /^[\d.]+$/.test(host) || host.endsWith(".localhost") || host.endsWith(".internal")) return null;
  return host;
}

/** A cookie belongs to a site when its domain is the site or a subdomain of it (the same rule as the host's). */
export const cookieOfSite = (domain: string, site: string): boolean => {
  const d = domain.replace(/^\./, "").toLowerCase();
  return d === site || d.endsWith(`.${site}`);
};

export interface StateStore {
  /** The kept cookies of these sites (sites with none, or that no longer open, give none). */
  load(userId: string, sites: readonly string[]): Promise<LinkCookie[]>;
  /** Keep this site's cookies (only cookies of that site are kept). An empty list forgets the site. */
  save(userId: string, site: string, cookies: readonly LinkCookie[]): Promise<void>;
  forget(userId: string, site: string): Promise<void>;
}

const keyOf = (userId: string, site: string) => `browser-state/${userId}/${createHash("sha256").update(site).digest("hex").slice(0, 32)}.json`;
const aadOf = (userId: string, site: string) => `browser-state:v1:${userId}:${site}`;

export function sealedStateStore(o: { kp: KeyProvider; blobs: Pick<BlobStore, "put" | "get" | "delete"> }): StateStore {
  const forget = async (userId: string, site: string) => {
    await o.blobs.delete(keyOf(userId, site)).catch(() => undefined);
  };
  return {
    forget,
    async save(userId, site, cookies) {
      const own = cookies.filter((c) => cookieOfSite(c.domain, site));
      if (own.length === 0) return forget(userId, site);
      const sealed = await encrypt(o.kp, JSON.stringify(own), aadOf(userId, site));
      await o.blobs.put(keyOf(userId, site), Buffer.from(JSON.stringify({ v: 1, ...sealed })), "application/json");
    },
    async load(userId, sites) {
      const out: LinkCookie[] = [];
      for (const site of sites) {
        try {
          const box = JSON.parse((await o.blobs.get(keyOf(userId, site))).toString("utf8")) as { v: number; ciphertext: string; dataKeyId: string };
          const list = JSON.parse(await decryptField(o.kp, { ciphertext: box.ciphertext, dataKeyId: box.dataKeyId }, aadOf(userId, site))) as unknown[];
          for (const c of list) {
            const p = zLinkCookie.safeParse(c);
            if (p.success && cookieOfSite(p.data.domain, site)) out.push(p.data);
          }
        } catch {
          /* none kept, or it does not open: the site starts signed out */
        }
      }
      return out;
    },
  };
}
