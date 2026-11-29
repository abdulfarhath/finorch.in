import { SHELL_TERMS as T } from "@orchesh/shared";

/** The menu (SPEC-2 §2): Home, Agents, Settings. `icon` is a key of `ICONS` in icons.tsx. */
export const NAV = [
  { href: "/", label: T.nav.home, icon: "home" },
  { href: "/agents", label: T.nav.agents, icon: "agents" },
  { href: "/settings", label: T.nav.settings, icon: "settings" },
] as const;
