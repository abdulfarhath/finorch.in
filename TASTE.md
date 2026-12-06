# Taste: Finorch

Read before any design, UI, copy or product decision. The owner's own words come first.

## Rules (confirmed)

- **The mascot is the round visor head (owner, 2026-12-06).** The owner validated the VCFO export screenshots
  (`pre-cleanup-2026-12-06:archive/history/avatar-refactor/screenshots/Main.png`) and chose the final logo whose O is this head (F-22, F-23).
  Do: round dark head, white oval visor, two dark pill eyes, two slanted stripes in the agent colour; agent =
  round colour badge, helper = square slate badge, subagent = flat circle with white letters. Don't: tab or
  shield heads, caps, uniforms, angry brows. (Replaces the 2026-12-02 rule "no visors, small smile".)
- **Logo = the final image, never redesigned (owner, 2026-12-06, F-23).** Master:
  `docs/design/logo/final/finorch-logo.png` (white slanted capitals FINORCH, the O is the visor head).
  Owner: "Don't redesign it or don't come up with any changes. I want this exact logo to be used everywhere."
  Do: use the master and the files `derive.py` cuts from it; icons have no background (like the ChatGPT tab
  icon). Don't: redraw, restyle, add a tile behind the icon. Name on screen is always FINORCH.
  Tagline "THE WEB, AUTOMATED..." sits under the wordmark, right-aligned, small, muted, slanted (F-24).
  Icons (tab, toolbar, extension) never have a background square. (Replaces the 2026-12-02 lower-case logo rule.)
- **Plain words.** The owner finds complex English hard. Short sentences; one word per thing
  (SPEC-2 §2 word list).
- **No military words.** commander, officer, soldier, mission are banned on screen (SPEC-2 §2).

## Proposed (not yet confirmed)

- 2026-12-02: one soft accent per screen; the brand indigo `#635bff` is the mascot's colour, so other
  screen parts stay calm.

- 2026-12-06: **Small, neat, simple, like WhatsApp.** Owner: "everything is bulky and chunky", "keep
  everything small and neat and simple just like how WhatsApp appears". Do: bubbles, thin bars, one input line,
  13-15px text, 28px buttons. Don't: big boxed cards, big buttons, wide side bars.
- 2026-12-06: **Side nav: names visible, not icons only.** Owner (correction): "the side navbar should be open. Not
  only icons, I need the names as well." Do: an open nav of about 184px, each row icon + name (new chat, home,
  agents, settings), 36px rows, 14px names; on a phone a tab bar with a small name under each icon, no taller than
  56px. Don't: an icon-only rail with tooltips. **Supersedes** the M4 W3 "56px icon rail" (from "the side navigation
  bar has taken a lot of space"): keep it narrow, but with names.
- 2026-12-06: **A used card goes quiet; numbers agree.** Owner's screenshots: buttons stayed live after a step was
  done; the panel said "Step 3 of about 10" while the card said "2 of 2"; mono chips "your turn", boxed "learning".
  Do: one quiet line ("done ✓") when a card is used; one status line in plain words; one source for the step count.
  Don't: monospace chips, boxed badges, dead buttons.
- 2026-12-06: **Every page looks like the chat.** Owner on the run page: "Why is this page so ugly?" Do: the same
  calm, small style on every screen; plain words; one main button. Don't: big icon tiles, large serif headlines,
  run ids ("run 82c0"), code names (session.search_query) in the main view, a side column that repeats the page.
- 2026-12-06: **One chat = one agent.** Owner: "when I want a new order I open a new chat"; never ask whether a
  message is a new order.
- 2026-12-06 night: **Home = the chat.** Owner's Phase 3 menu: opening home shows the chat. Do: home · chats ·
  agents · connectors · activity, and a "chats" row that shrinks the menu to icons with the chat list beside it
  (hover shows the full menu again). Don't: a separate "new chat" row, a "your turn" page or count (what needs you is
  a card in the chat). The icon rail is only for while the chat list is open; the normal menu keeps its names (H8).
- 2026-12-06 night: **Icons only in the chat header.** Owner: like Claude Code in VS Code. Do: ✎ new chat and 🕘
  previous chats at the top right of the chat, each with a tooltip and an aria-label. Don't: words or big buttons
  in the chat header; icon-only rows anywhere else.
- 2026-12-06 night: **No page that repeats another.** Do: one place per thing: memory, usage, files are sections of
  settings (opened from ⚙ beside the user's name, a left list of sections like Claude and ChatGPT settings). Don't:
  a menu row, a side panel or a page that shows what another page already shows.
- 2026-12-06 night: **Tables + plain words (ASD-STE100).** Reports, plans and notes to the owner use full-border
  tables and Simplified Technical English: short sentences, one word per thing, active voice.

## Anti-patterns

- A design file that is not in the repo (the loop builds what it can read).
- A mascot that looks like another product's bot (visor bots, crewmates). Keep ours original.
