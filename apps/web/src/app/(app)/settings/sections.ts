/** loop 9.8: the one Settings page and its section anchors (brief 2.7 + Theme, SPEC-2 §3.3), in screen order. */
export const SECTIONS = ["api-key", "sites", "browser", "theme", "sign-out"] as const;
export type Section = (typeof SECTIONS)[number];

/** Link to a section of `/settings`; `domain` (already a clean host) pre-fills the sites check form. */
export function settingsHref(section: Section, domain?: string): string {
  return `/settings${domain ? `?domain=${encodeURIComponent(domain)}` : ""}#${section}`;
}
