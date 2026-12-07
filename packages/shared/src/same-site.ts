/**
 * D-core3-b5b: the one rule for "the same site" between the server (search templates) and the extension (the allow-list
 * check of OPEN). Two hosts are the same site when they are equal after lower-casing, removing a trailing dot and removing
 * ONE leading "www.". Nothing broader: no other subdomain (m.youtube.com), no registrable-domain rule. A port, when
 * given ("host:8443"), must match.
 */
export function siteKey(host: string): string {
  const m = /^(.*?)(:\d+)?$/.exec(host.trim().toLowerCase());
  const name = (m?.[1] ?? "").replace(/\.$/, "").replace(/^www\./, "");
  return `${name}${m?.[2] ?? ""}`;
}

export function sameSite(a: string, b: string): boolean {
  const x = siteKey(a);
  return x !== "" && x === siteKey(b);
}
