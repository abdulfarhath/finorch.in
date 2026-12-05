# Taste: Finorch

Read before any design, UI, copy or product decision. The owner's own words come first.

## Rules (confirmed)

- **The mascot is round and cute.** Owner, 2026-12-02: "it was round and cute, the one you made in app is
  shit". Why: the agents are friendly helpers for accountants, not soldiers or robots.
  Do: round head, big eyes with a sparkle, small smile, soft cheeks. Don't: tab or shield shapes, visors,
  caps, angry brows, sharp corners on the head.
- **Logo: simple and cute, the mascot is the "o".** Owner, 2026-12-02: "putting our agent avatar in place of
  o in finorch, keep it simple and cute". Do: lower-case monoline letters with round ends, one colour, the
  mascot as the only colour spot. Don't: gradients, taglines, extra shapes, a second icon.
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

## Anti-patterns

- A design file that is not in the repo (the loop builds what it can read).
- A mascot that looks like another product's bot (visor bots, crewmates). Keep ours original.
