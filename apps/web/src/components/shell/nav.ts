import { CONNECTOR_TERMS, SHELL_TERMS as T, WORKFLOW_UI_TERMS as WT } from "@orchesh/shared";

/**
 * The menu. SPEC-2 §2 had Home, Agents, Settings; the owner's menu plan (6 Dec 2026, D-142) added activity (the
 * library row went into the Agents chart, D-166).
 * Phase 3 (owner, 6 Dec night, D-165): home is the chat (the "new chat" row went to the chat header), a "chats" row
 * opens the chat list beside an icon rail (`href` null: it is a button), and "your turn" is gone (what needs the user is
 * a card in the chat). `icon` is a key of `ICONS`.
 */
export const NAV = [
  { id: "home", href: "/", label: T.nav.home, icon: "home" },
  { id: "chats", href: null, label: T.nav.chats, icon: "chats" },
  { id: "agents", href: "/agents", label: T.nav.agents, icon: "agents" },
  // #5 workflows: chains of saved skills
  { id: "workflows", href: "/workflows", label: WT.nav, icon: "workflows" },
  // D-156 (owner, 6 Dec): the apps FINORCH links to
  { id: "connectors", href: "/connectors", label: CONNECTOR_TERMS.nav, icon: "connectors" },
  { id: "runs", href: "/runs", label: T.nav.activity, icon: "runs" },
] as const;

/**
 * D-168 (owner, 6 Dec night): the bottom of the menu is the user's avatar + name (opens the profile section of
 * settings), then a settings icon and a help icon. Memory, usage and files are sections of settings, not menu rows.
 */
export const BOTTOM_LINKS = [
  { id: "settings", href: "/settings", label: T.nav.settings, icon: "settings" },
  { id: "help", href: "/help", label: T.nav.help, icon: "help" },
] as const;

/** The profile section of settings (the avatar + name at the bottom of the menu). */
export const PROFILE_HREF = "/settings";

/** "all chats": the /chats page lists every chat, with a search (D-165). One constant, one place. */
export const ALL_CHATS_HREF = "/chats";

/** A chat opens on home (home is the chat). */
export const chatHref = (id: string) => `/?chat=${encodeURIComponent(id)}`;

/** The id of the chat list beside the menu (the chats button's aria-controls). */
export const CHATS_PANEL_ID = "chats-panel";
