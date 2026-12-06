/**
 * D-165 / U2 (owner, 6 Dec night): the side menu's states, as a pure reducer (no React, unit-tested in rail.test.ts).
 *   open  the open menu with names (TASTE: names visible)
 *   rail  "chats" was picked: the menu is a column of icons and the chat list opens beside it
 *   peek  the pointer (or focus) is on the rail: the open menu shows again over the list, so another row can be picked
 * Like the Slack and Linear sidebars: an icon rail + a list, and the full menu on hover.
 */
export type RailState = { panel: boolean; peek: boolean };
export type RailEvent =
  | { type: "toggle" }
  | { type: "enter" }
  | { type: "leave" }
  | { type: "escape" }
  /** `wide`: the list sits beside the menu (else it is a full-screen sheet on a phone). */
  | { type: "pick"; href: string; wide: boolean };

export const RAIL_CLOSED: RailState = { panel: false, peek: false };

/** A link that keeps the chat list open: home and a chat on home (home is the chat). */
const keepsList = (href: string) => href === "/" || href.startsWith("/?");

export function railReduce(s: RailState, e: RailEvent): RailState {
  switch (e.type) {
    case "toggle":
      return s.panel ? RAIL_CLOSED : { panel: true, peek: false };
    case "enter":
      return s.panel && !s.peek ? { panel: true, peek: true } : s;
    case "leave":
      return s.peek ? { panel: s.panel, peek: false } : s;
    case "escape":
      if (s.peek) return { panel: s.panel, peek: false };
      return s.panel ? RAIL_CLOSED : s;
    case "pick":
      if (!s.panel) return s;
      // D-rev18: on a phone the sheet covers the page, so a pick always closes it (the chosen chat must show)
      if (!e.wide) return RAIL_CLOSED;
      return keepsList(e.href) ? (s.peek ? { panel: true, peek: false } : s) : RAIL_CLOSED;
  }
}

export const railMode = (s: RailState): "open" | "rail" | "peek" => (!s.panel ? "open" : s.peek ? "peek" : "rail");
