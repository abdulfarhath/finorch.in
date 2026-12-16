/**
 * D-168 / U10 (owner, 6 Dec night): settings in one place, like Claude and ChatGPT settings: a left list of sections,
 * each section its own route under /settings (so a deep link such as /settings/memory works), profile at /settings.
 * Replaces loop 9.8's one long page with anchors; the old anchors map to the sections (`OLD_ANCHORS`).
 */
export const SECTIONS = ["profile", "memory", "sites", "usage", "credits", "files", "security", "browser", "tasks", "api"] as const;
export type Section = (typeof SECTIONS)[number];

/** loop 9.8's anchors on the one settings page -> the section that holds that content now. */
export const OLD_ANCHORS = {
  "api-key": "usage",
  sites: "sites",
  browser: "browser",
  theme: "profile",
  "sign-out": "security",
  memory: "memory",
} as const satisfies Record<string, Section>;
type OldAnchor = keyof typeof OLD_ANCHORS;

/** The route of a section: profile is /settings itself. */
export const sectionHref = (s: Section): string => (s === "profile" ? "/settings" : `/settings/${s}`);

/**
 * Link to a settings section (or an old anchor name, as chat cards still say "api-key" / "sites"); `domain` (already
 * a clean host) pre-fills the sites check form.
 */
export function settingsHref(section: Section | OldAnchor, domain?: string): string {
  const s: Section = (SECTIONS as readonly string[]).includes(section) ? (section as Section) : OLD_ANCHORS[section as OldAnchor];
  return `${sectionHref(s)}${domain ? `?domain=${encodeURIComponent(domain)}` : ""}`;
}

/** An old `/settings#<anchor>` link: the section it means, or null. */
export function sectionOfHash(hash: string): Section | null {
  const h = hash.replace(/^#/, "");
  return Object.hasOwn(OLD_ANCHORS, h) ? OLD_ANCHORS[h as OldAnchor] : null;
}

/** The section shown at a path (/settings and anything unknown under it = profile). */
export function sectionOfPath(path: string): Section {
  const s = path.split("/")[2] ?? "";
  return (SECTIONS as readonly string[]).includes(s) ? (s as Section) : "profile";
}

/**
 * Old page URLs (/memory, /usage, /files) redirect to their section; the query words the section reads (`keep`) are
 * carried over, only when they are plain strings.
 */
export function movedHref(section: Section, sp: Record<string, string | string[] | undefined>, keep: readonly string[]): string {
  const q = new URLSearchParams();
  for (const k of keep) {
    const v = sp[k];
    if (typeof v === "string" && v.length <= 200) q.set(k, v);
  }
  const qs = q.toString();
  return `${sectionHref(section)}${qs ? `?${qs}` : ""}`;
}
