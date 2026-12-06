# UI.md — how to build the screens

Updated 1 Dec 2026 for DECISIONS F-21 (names, avatars, smaller app). Sources: `pre-cleanup-2026-12-06:archive/history/avatar-refactor/PLAN.md`,
`pre-cleanup-2026-12-06:archive/history/SIMPLIFY_BRIEF.md`, `specs/SPEC-2-ui.md`.

## 1. Source of the look

| What | File | Rule |
|---|---|---|
| Stylesheet | `apps/web/src/app/hallmark.css`, `apps/extension/static/hallmark.css` | Every colour is a token with a light and a dark value. No hard-coded colours in components |
| Theme | `data-theme="light"` / `"dark"`, or no attribute = system (`prefers-color-scheme`) | Choice on Settings, kept in `localStorage`; an inline script in the root layout sets it before paint |
| Avatars | `docs/design/avatars/mascot.py` → `apps/web/public/avatars/`, `apps/extension/static/avatars/` | `<Avatar role palette glyph acronym working>` (`apps/web/src/components/Avatar.tsx`) |
| Layout reference | `pre-cleanup-2026-12-06:archive/history/avatar-refactor/vcfo-export/Agents.dc.html` (agents page), `Dispatch.dc.html` (dispatch) | The old `pre-cleanup-2026-12-06:archive/design-old/screens/*` are superseded (see `docs/design/DESIGN.md`) |
| Words | `packages/shared/src/terms.ts` | No hard-coded UI words in components; banned words in §5 |

## 2. Layout

```
 +-----------+--------------------------------------------------+
 | side nav  | main                                             |
 |           |                                                  |
 | Orchesh   | Home: order box, saved subagents, the thread     |
 | Home      |   (dispatch animation, one live line, cards)     |
 | Agents    | Agents: agent cards, helpers footer              |
 | Settings  | Settings: one page, five sections                |
 |           |                                                  |
 | user      |                                                  |
 +-----------+--------------------------------------------------+
```

| Nav item | Page | Holds |
|---|---|---|
| Home (`/`) | the chat | Order box, saved subagents (circle, name, agent, [Run], "History"), empty state (mascot + up to 4 suggestions), the newest order's thread. `/chat` redirects here |
| Agents (`/agents`) | agent cards | Avatar, A-code, name, one-line description, subagent count, activity line with status dot, "N running" / "N waiting on you" chips, "open →"; helpers footer row |
| Settings (`/settings`) | one page | API key, Sites I allow, This browser, Theme, Sign out (two-step login and delete account sit here) |

Reached only by link: a subagent page (`/skills/[subagentId]`) and its History (`/skills/[subagentId]/history`:
runs, files, usage, steps); `/runs`, `/files`, `/usage` only from History. No session, teach, template,
welcome or draft-review pages.

## 3. Avatars

| Who | Avatar | Where |
|---|---|---|
| Orchesh (`orchestrator`) | mascot, no badge | Home empty state, chat messages, top of the dispatch animation |
| agent | mascot + round badge in the agent's colour (`agentPalette`: gst, shopping, reports, hr, sand, cyan) | Agents page cards, dispatch |
| subagent | flat circle in its agent's colour with an acronym or glyph (React, no file) | Saved list, run rows, result card, side panel |
| helper (explorer, resolver, recipe-tidy, router) | mascot + square slate badge | Agents page footer only; never given an order |

State is not in the avatar: a status dot on the activity line and a `StatusChip` ("running", "your turn",
"failed", "done"). The eyes blink only while working and never under `prefers-reduced-motion`.
Alt text: "Orchesh", "GST agent", "LUT subagent, GST agent", "explorer helper".

## 4. Cards and live progress

Eight cards are shown: `text`, `run_progress`, `your_turn`, `field_review`, `rule_confirm`, `missing_data`,
`error`, `result`. Any other kind in an old message renders as one line of plain text. The `result` card of a
learning run holds the name field and [Save] (saves and signs in one click), and thumbs up/down with a fixed
reason list. Buttons send actions to the server; never run AI text.

On every order the dispatch animation (SVG + CSS, about 1.5 s, once; final state at once under reduced motion)
shows Orchesh → agent → the picked subagent (or a dashed "new" circle when learning starts), then folds into
one live line that updates in place (fed by `/api/chat/stream`). The side panel shows the same diagram and line.

## 5. Copy rules

| Rule | Example |
|---|---|
| Lowercase for nav, buttons, headings, readouts | "give order", "your turn" |
| Sentence case for row titles | "Enter the OTP for the GST portal" |
| State, comma, reason | "failed, portal timed out" |
| No "please", no "successfully", no exclamation marks | — |
| Banned on screen | commander, officer, soldier, skill, session, gate, sign, draft, version, mission |
| Use instead | Orchesh, home, agent, subagent, helper, your turn, learning, run, save, allowed site |
| Contrast | WCAG AA in light and dark: 4.5:1 text, 3:1 large text and UI |
