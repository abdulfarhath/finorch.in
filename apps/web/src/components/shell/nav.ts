import { CONNECTOR_TERMS, SHELL_TERMS as T } from "@orchesh/shared";

/**
 * The menu. SPEC-2 §2 had Home, Agents, Settings; the owner's menu plan (6 Dec 2026, D-142) adds your turn, library
 * and activity, and moves settings into the user menu with files, usage, memory and help. `icon` is a key of `ICONS`.
 */
export const NAV = [
  { href: "/", label: T.nav.home, icon: "home" },
  { href: "/your-turn", label: T.nav.yourTurn, icon: "yourTurn" },
  { href: "/agents", label: T.nav.agents, icon: "agents" },
  { href: "/library", label: T.nav.library, icon: "library" },
  // D-156 (owner, 6 Dec): the apps FINORCH links to
  { href: "/connectors", label: CONNECTOR_TERMS.nav, icon: "connectors" },
  { href: "/runs", label: T.nav.activity, icon: "runs" },
] as const;

/** The user menu's page links (under the user's name at the bottom of the menu). */
export const USER_LINKS = [
  { href: "/files", label: T.nav.files },
  { href: "/usage", label: T.nav.usage },
  { href: "/settings#memory", label: T.nav.memory },
  { href: "/settings", label: T.nav.settings },
  { href: "/help", label: T.nav.help },
] as const;
