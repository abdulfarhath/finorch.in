# Orchesh: drop Commander/Officer/Soldier, move to the new avatar system

## Context

Orchesh currently shows a military metaphor (DECISIONS F-06): commander (shield), officer (hexagon, peaked cap), soldier (circle). There are 61 prebuilt SVGs in `fix-kit/design/avatars/svg`, produced by `avatar.py`. The owner wants that metaphor gone. The new look comes from the "VCFO Agent Icons" design export, found at `~/Downloads/vcfo-agent-icons/` (from artifact Rc1qM7xunM8XDzsosUL62X). That design uses a dark mascot head with a coloured corner badge, flat sub-agent circles, and slate square badges for shared agents.

Two extra requirements from the owner:
1. Map the new avatars onto Orchesh's 3-level hierarchy clearly.
2. If the mascot looks like another product's avatar (Grok, Dot, chatbot bots and so on), change it so it is original.

Code names already stay `orchestrator` / `agent` / `subagent` (F-06). Every UI word comes from `packages/shared/src/terms.ts`, so the rename is mostly copy plus avatars. Data and logic stay as they are.

## 1. Hierarchy: how the avatars are classified

Each level differs by **shape**: mascot or no mascot, and round or square badge. **Colour** marks the domain. **State** moves out of the avatar into a chip.

| Code name | Old UI name | New UI name | Avatar | Colour |
|---|---|---|---|---|
| `orchestrator` (one per account) | commander | **Orchesh** (the app speaks as itself) | Mascot, **no badge**, brand indigo accent, larger (64–96px) | brand `#635bff` |
| `agent` (one per domain, e.g. GST, HR, reports) | officer | **agent** | Mascot + **round badge** in the agent's colour with a domain glyph (like A1–A6) | `officerPalette` renamed `agentPalette` (6 colours from tokens.json) |
| `subagent` (one saved, signed task) | soldier | **subagent** (owner's choice, 30 Nov; matches the code name) | **No mascot.** Flat circle in the parent agent's colour, holding an acronym (GST, TDS, EPF) or a process symbol | parent agent's colour |
| internal AI helpers (`explorer`, `resolver`, `recipe-tidy`, router) | none | **helpers** (shown only on the agents page footer, never tasked) | Mascot + **square slate badge** (like "Shared SBC agents") | one slate colour |

The owner fixed the UI words as **Orchesh / agent / subagent / helper**, used from now on everywhere (code, docs, design). The side nav `skills` item becomes `subagents`. Routes stay `/skills/[subagentId]` (a route rename would break links; record it as a shortcut).

Design reference, already published (private): https://claude.ai/artifact/GhubS2RM26zsVJRgY4i8fx. It shows the 4 types, the palette, helpers, sizes, hierarchy and the state chips. Its copy still says "Skill" and must be changed to "Subagent" in the first step.

**State** (idle / working / waiting / blocked / done): today each avatar has 5 ring-colour variants. Replace them with:
- a status dot on the card's activity line (like the "Checking applicability…" row), and
- chips such as "1 running" and "1 waiting on you".

The avatar keeps only the eye blink while working (the `.eyes` animation in the export; off under `prefers-reduced-motion`). This drops the asset count from 61 files to a handful of composable parts.

## 2. Originality check and mascot change (do this first, before code)

The export's mascot (dark rounded head, white offset visor, two pill eyes, diagonal highlight) is a common "visor bot" style. It sits close to crewmate-visor characters and several chatbot mascots. That risk is too high to ship unchecked.

Steps:
1. Put the current mascot side by side with known AI and bot avatars: Grok, Dot (New Computer), Discord Clyde, Copilot, Gemini, Perplexity, Character.ai bots, the Among Us crewmate, Duolingo-style blobs. Use WebSearch for each product's current logo or mascot, and record what is close and why.
2. Draw a new Orchesh-own mascot that keeps the export's system (head + corner badge, sizes, blink) but changes the identifying features. Candidate directions, shown as 3 options on one design artifact page for the owner to pick:
   - **a. Baton head**: the head outline is an "o" ring broken by a diagonal conductor's baton (ties to "orchesh" / orchestra), with dot eyes inside the ring.
   - **b. Tab head**: the head is a browser-tab silhouette (rounded top corners, flat bottom) with two eyes; this ties to "works in your tab".
   - **c. Stamp head**: a rounded square with a stamped-seal edge, eyes as two short dashes; this ties to "save and sign".
3. Repeat the side-by-side check on the chosen option. Only then generate assets.

Rule kept: no product names, logos or characters from other apps in our files.

## 3. Assets

- New generator `fix-kit/design/avatars/mascot.py`, replacing `avatar.py` (moved to `fix-kit/reference/` per the never-delete rule). It outputs:
  - `orchestrator.svg`
  - `agent-<palette>.svg` × 6 (mascot + round badge, glyph slot)
  - `helper-<name>.svg` × 4 (mascot + slate square badge)
  - a sub-agent circle as a **React component** (colour + acronym/glyph props), not files
  - `index.json` and `avatar-sheet.png`
- Glyphs come from an open icon set already in the repo (check `apps/web` for lucide-react before adding anything).
- Copy the SVGs to `apps/web/public/avatars/` and `apps/extension/static/avatars/`. Move the old commander/officer/soldier files to `_archive`-style `fix-kit/reference/old-avatars/`.

## 4. Code changes

| Area | File(s) | Change |
|---|---|---|
| Words | `packages/shared/src/terms.ts` | `orchestrator: "orchesh"`, `agent(s): "agent(s)"`, `subagent(s): "subagent(s)"`, `home: "home"` (was "command deck"), `onMission: "running"`, `saveSoldier` key renamed `saveSubagent`, nav `skills` renamed `subagents`, and so on. Add a `helper` word. Sweep every sentence that says commander/officer/soldier. |
| Enums | `packages/shared/src/enums.ts` (+ regenerate `gen/enums.zod.ts`, `packages/db/src/gen/enums.ts`) | `avatarRole: ["orchestrator","agent","subagent","helper"]`, `officerPalette` renamed `agentPalette`, `avatarState` kept for logic. Check first that no DB column uses these enums. If one does, add a migration through the `add-migration-rls` skill. |
| Avatar | `apps/web/src/components/Avatar.tsx`, `components/templates/Avatar.tsx` | New props `{ role, palette, glyph, acronym, working }`. Role picks mascot vs circle and badge shape. Keep `avatarStateFor` (it feeds the status chip now). Add `<StatusChip>`. |
| Styles | `apps/web/src/app/hallmark.css`, `apps/extension/static/hallmark.css` | Remove the shield/hexagon/ring classes. Add badge, circle and blink. Tokens come from `ds/vcfo-spectrum/tokens.json`, mapped onto existing Orchesh tokens without swapping the whole theme. |
| Screens | `lib/officers-page.ts` renamed `agents-page.ts`, `lib/save-soldier.ts` renamed `save-skill.ts`, `deck-data.ts`, `shell-data.ts`, `components/deck/*`, `components/shell/SideNav.tsx`, `ActivityPanel.tsx`, `skills/**`, `runs/[id]/RunLive.tsx`, `welcome/page.tsx`, `usage/page.tsx`, `chat/*`, `lib/cards/enrich.ts`, `lib/engine/finish.ts`, `replay-cards.ts`, `templates/renderers/orchestrator.tsx`, `templates/samples.ts` | Rename local variables and identifiers that say officer/soldier/commander in UI-facing code. Use the new Avatar. Agents page layout follows `Agents.dc.html` (agent cards → sub-agent count, activity line, chips, helpers footer). |
| Extension | `apps/extension/**` (side panel, `ext-protocol.ts` labels) | Same words and avatars. Protocol message *types* stay unchanged, only labels change. |
| AI prompts | `packages/ai-proxy/src/prompts.ts`, `fix-kit/prompts/system/commander.md` renamed `orchestrator.md` | The text the AI shows the user uses the new words. Internal role names stay. |
| Docs | `fix-kit/DECISIONS.md` (new F-21 replaces F-06/F-07), `plan/UI.md` §3, `design/DESIGN.md`, `CLAUDE.md` §4, `docs/STATUS.md`, `FIX_DECISIONS_TAKEN.md` row | Record the switch. Design screens `fix-kit/design/screens/Commander.html`, `Officers.html`, `Soldier.html`, `SaveSoldier.html` get renamed and restyled (or marked superseded, with the VCFO-export screens used as reference). |

Leave alone: DB table names, routes keyed by `subagentId`, the run engine, gates (R4) and privacy rules (R2/R3).

## 5. Order of work

0. Open artifacts in Firefox. Today `/artifacts` and links go to the system default browser, **Brave** (`xdg-settings` = `brave-browser.desktop`); that is the "different browser, different icon". Fix only for Claude Code: add `"env": { "BROWSER": "firefox" }` to `~/.claude/settings.json` (and `~/.claude-account2/settings.json` for cfarhath) via the `update-config` skill. Leave the system default as Brave, because OpenCLI depends on Brave (`claude_help/SETUP.md`). Firefox must be signed in to the same claude.ai account as this Claude Code account (cvcfo), or the private artifact shows "not found". Save a memory: "open artifacts in Firefox".
1. Change "Skill" to "Subagent" on the avatar-types canvas. Then do the originality check and show 3 mascot options on the same canvas (new artboards). **Owner picks.**
2. `mascot.py` + assets + sheet.
3. `terms.ts` + `enums.ts` + regenerated enums.
4. `Avatar` + `StatusChip` + CSS.
5. Screen sweep (web), then extension, then prompts.
6. Docs + decision rows.
7. Final grep: `grep -rniE "commander|officer|soldier" apps packages prompts` returns only code-name comments or nothing.

## Verification

- `pnpm typecheck && pnpm lint && pnpm build` pass.
- The grep in step 7 is clean in UI strings.
- Run the app (Postgres 5433, app 3100, simulator 4000), then check home, agents, skills, skill save, run live, usage and welcome in the browser. Load the extension and check the side panel. Take screenshots of each against `Agents.dc.html`.
- Check the avatar sheet visually at 32/48/96px in light and dark. Alt text reads "GST agent", "GST REG-01 skill", "Orchesh".
- Turn on reduced motion: no blink.
- Re-run the round 3 Playwright flows (pair, Prepare + check, Teach) to confirm the labels changed and nothing broke.
