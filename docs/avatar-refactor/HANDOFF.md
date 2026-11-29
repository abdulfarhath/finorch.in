# Handoff: Orchesh avatar and naming refactor

Written 30 Nov 2026 by the cvcfo chat. The next chat (another account) continues from here.
Read this file first, then `PLAN.md` in this folder (it is the approved plan).

## Goal

Drop the military UI names and avatars (commander / officer / soldier) and switch to a new mascot avatar system, using the VCFO Agent Icons design as the base. The owner has two extra rules:

1. The levels must be easy to tell apart.
2. The mascot must not look like another product's avatar (Grok, OpenAI "dots", Meta "Jolly", Copilot, Clyde, Among Us crewmate and so on). If it does, redesign it.

## Decisions taken by the owner (binding)

| # | Decision |
|---|---|
| 1 | UI names: commander -> **Orchesh**, officer -> **agent**, soldier -> **subagent** (not "skill"), plus a new **helper** tier (explorer, resolver, tidy, router). Use these words everywhere from now on. |
| 2 | Code names stay `orchestrator` / `agent` / `subagent` (already true, F-06). |
| 3 | Avatar classes: Orchesh = face, no badge. Agent = face + round badge in its colour. Subagent = flat circle, no face, parent's colour, with a form code or icon. Helper = face + square slate badge. State is shown in a chip, not on the avatar. |
| 4 | Artifacts stay **private**. Never share them or suggest sharing. |
| 5 | Open artifacts in **Firefox**, never in the system default (Brave). |

## Done so far

- Found the design export: `~/Downloads/vcfo-agent-icons/` (zip: `~/Downloads/vcfo-agent-icons.zip`). It came from artifact Rc1qM7xunM8XDzsosUL62X, which belongs to the other claude.ai account, so cvcfo could not read it. The `.dc.html` files are plain HTML with inline SVG, and `support.js` is not needed. Tokens are in `project/ds/vcfo-spectrum/tokens.json`.
- Approved plan: `PLAN.md` (copy of `~/.claude/plans/we-are-now-gonna-merry-bubble-of-21d7cb31-5b10-447a-8c7e-cad081885725.md`).
- Designed the avatar types as a Design canvas with two boards:
  - "Avatar types": the 4 types, 6 agent colours, helpers, sizes.
  - "Hierarchy and states": the tree, state chips and an example agent card.
  - Source files: `design-canvas/` (canvas.json, Main.dc.html, Hierarchy.dc.html). "Skill" is already renamed to "Subagent" in them.
  - The published copy (https://claude.ai/artifact/GhubS2RM26zsVJRgY4i8fx) is **gone** for cvcfo ("deleted or no write access"), probably because the account changed mid-session. **Next step: recreate it** from `design-canvas/` on your account. Publish with the Design type, `type_url` https://claude.ai/artifact/QKN21svewxgyPb6SYRqWnd and title "Orchesh Avatar Types", then send `project/canvas.json` + `project/Main.dc.html`, then `project/Hierarchy.dc.html`. Open it with `firefox <url>`.
- Screenshots of the VCFO export screens: `screenshots/` (agents.png, SubAgents.png, Shared.png, AgentA1.png, States.png, Main.png).
- Set `"env": {"BROWSER": "firefox"}` in `~/.claude/settings.json` and `~/.claude-account2/settings.json` (backups at `*.bak-2026-11-30`). It takes effect after a Claude Code restart. The system default browser stays Brave, because OpenCLI needs it.
- Originality research (first pass):
  - OpenAI **dots** (29 Sep 2026): plush emoji-like shapes (blue cloud, green frog, yellow triangle with glasses).
  - Meta **Jolly** (Muse agent, Sep 2026): fuzzy mascot with rosy cheeks.
  - Grok: anime and red-panda companions, plus a slashed-circle logo.
  - GitHub Copilot: mascot with a goggles/visor face.
  - Verdict: the export mascot (dark round head, white offset visor, two pill eyes, diagonal stripes) is a generic "visor bot" and sits close to the Copilot visor face and the Among Us crewmate visor. **It must be redesigned.** The canvas currently uses it only as a placeholder.

## Next steps (in order)

1. Recreate the canvas (see above) and open it in Firefox.
2. Add 3 mascot head options as new artboards on that canvas:
   - a. **Baton head**: an "o" ring broken by a conductor's baton.
   - b. **Tab head**: a browser-tab silhouette.
   - c. **Stamp head**: a rounded square with a seal edge, dash eyes.
   Keep the badge system and blink. Compare each side by side with Copilot, dots, Jolly, Clyde and the crewmate. **The owner picks one.**
3. Then follow `PLAN.md` §3 to §5:
   - `mascot.py` and the assets
   - `terms.ts` and `enums.ts`
   - `Avatar` and `StatusChip`, plus CSS
   - the screen sweep, the extension and prompts
   - docs (DECISIONS F-21, UI.md, DESIGN.md, STATUS.md)
   - a final grep for commander/officer/soldier

## Watch out

- The repo is on branch `loop/flowprint-port`, with **uncommitted work from another task** (`FIX_DECISIONS_TAKEN.md`, `SHORTCUTS.md`, `apps/extension/src/page/execute.ts`, `apps/web/src/lib/engine/*.ts`, `chat/actions.ts`, `held-start.ts`, `site-check.ts`, and the untracked `user-events.test.ts`). Do not mix the refactor into it. Ask the owner whether to commit or stash it, and branch off before you code. Nothing has been committed for this refactor.
- The repo's CLAUDE.md "build mode" (no questions, no tests) was written for the unattended fix loop. This refactor is owner-led: ask when a decision is the owner's.
- cvcfo memory notes (`open-artifacts-in-firefox`, `orchesh-avatar-naming`) live under `~/.claude/projects/-home-farhath-Documents/memory/`. The other account does not load them, and this file repeats what matters.
- Biggest code files for the rename (by hits): `packages/shared/src/terms.ts`, `apps/web/src/app/(app)/skills/**`, `lib/deck-data.ts`, `lib/shell-data.ts`, `chat/actions.ts`, `components/deck/DeckOrders.tsx`, `lib/officers-page.ts`, `runs/[id]/RunLive.tsx`, and `components/Avatar.tsx` (serves `/public/avatars/<role>-<who>-<state>.svg`). There is no DB column on the avatar enums so far, but check `packages/db/src/gen/enums.ts`.
