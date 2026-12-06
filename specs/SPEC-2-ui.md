# SPEC 2: avatars, simplify, dispatch animation, light/dark, Ask VCFO ports

Frozen. Approved by the owner on 2026-11-30 (plan approval in the owner's chat; mascot option b picked
the same day). The loop reads this file and never edits it. A change needs the owner.

Gate: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`.
Decisions: `docs/log/DECISIONS_LOG.md` (next free id D-122; D-115 and D-116 reserved). Shortcuts:
`docs/log/SHORTCUTS.md` (next free row 215). Branch: `loop/ui-refresh`.

## 0. Sources (read them; they are part of this spec)

| Doc | What it holds | How it applies |
|---|---|---|
| `pre-cleanup-2026-12-06:archive/history/avatar-refactor/PLAN.md` | avatar system, names, files to change (§1, §3, §4) | in full, except §2 (done) and §5 order (replaced by `loop/fix_plan.md`) |
| `pre-cleanup-2026-12-06:archive/history/SIMPLIFY_BRIEF.md` | 3 stages of simplification, rules, checks | in full, **except where §2 below overrides it** |
| `pre-cleanup-2026-12-06:archive/history/avatar-refactor/design-canvas/Mascots.dc.html` | the mascot heads; **option b, tab head, is the chosen one** | the head for every avatar |
| `pre-cleanup-2026-12-06:archive/history/avatar-refactor/design-canvas/Dispatch.dc.html` | the dispatch animation, first cut | §3.2 below |
| `pre-cleanup-2026-12-06:archive/history/avatar-refactor/mascot-options/gen.py` | source of the head and badge SVG | `mascot.py` starts from `head_tab`, `round_badge`, `square_badge`, `GLYPHS`, `AGENTS` |
| `pre-cleanup-2026-12-06:archive/history/avatar-refactor/vcfo-export/` | VCFO design export: `Agents.dc.html` (agents page layout), `States.dc.html`, `SubAgents.dc.html`, `ds/vcfo-spectrum/tokens.json` | layout and token reference only; the visor head in it is NOT used |
| `~/Documents/vcfo-suite/.claude/worktrees/ask-memory` (read-only, never edit) | the "Ask VCFO" chatbot | §3.4 below |

## 1. Rules that win over everything

R2 + R3 (the AI never sees or types a real value; read page text with `safeText`), R4 (login, captcha,
OTP, Aadhaar, DSC, EVC, payment, final submit are the user's), legal site check and government switch
stay, R8 (a saved subagent is still signed with `approveAndSign`), B5 (never cut validation, RLS, audit
rows, data-loss handling, accessibility), B7 (no deploy, push, real portal, real personal data, paid AI
call). No new runtime dependency without a decision row; framer-motion, next-themes and TanStack Query
are NOT added.

## 2. Where the two docs clash: the avatar plan wins

| Topic | Rule |
|---|---|
| Words on screen | commander/command deck -> **Orchesh** / **home**; officer -> **agent**; soldier/skill/task -> **subagent**; internal AI helpers -> **helper**. From the brief also: gate -> **your turn**; training/teach/demo -> **learning**; replay/mission -> **run**; save and sign/draft/version -> **save**; site rule -> **allowed site**; session not shown |
| Banned in user-facing text | commander, officer, soldier, skill (as a word for a saved task), session, gate, sign, draft, version, mission |
| Menu | **Home, Agents, Settings** (3 items) |
| Agents page | stays; layout per `vcfo-export/Agents.dc.html`: agent cards with avatar, subagent count, activity line with status dot, chips ("1 running", "1 waiting on you"), helpers footer |
| Agent choice in chat | the cards `agent_suggest`, `agent_create`, `subagent_pick` and actions `open_officer`, `pick_another`, `agent_create` leave the chat; `writeDraft` keeps placing by keyword; the result card says "saved under <agent> agent" |
| Brief 3.2 (hidden default group, remove `suggestPlacement`) | **not done**: agents stay |
| Brief 2.10 unreachable pages | as listed, **minus `/agents` and `/agents/[id]`**, which stay |
| Saved list on Home | the user's subagents with an approved skill: subagent circle in the agent's colour, name, agent name, [Run], "History" |

## 3. Additions

### 3.1 Avatars (avatar PLAN §1, §3, §4 with head b)

- `docs/design/avatars/mascot.py` replaces `avatar.py`; outputs `orchestrator.svg`, `agent-<palette>.svg`
  x6, `helper-<name>.svg` x4 (explorer, resolver, recipe-tidy, router), `index.json`, `avatar-sheet.png`
  (sheet optional if no image library is installed: then an `avatar-sheet.html`; shortcut row).
- Old `avatar.py` and the 61 old SVGs move to `pre-cleanup-2026-12-06:archive/fix-kit-v3/reference/old-avatars/` (move, never delete).
- Copies in `apps/web/public/avatars/` and `apps/extension/static/avatars/`.
- Subagent circle is a React component (colour + acronym or glyph), not a file.
- `Avatar` props `{ role, palette, glyph, acronym, working }`; `StatusChip`; blink only while working,
  off under `prefers-reduced-motion`. Alt text: "Orchesh", "GST agent", "LUT subagent, GST agent",
  "explorer helper".

### 3.2 Dispatch animation

On every order (Home chat and extension side panel): Orchesh at top; lines to the agents; the picked
agent's line draws in its colour, others fade; its subagents fan out; the picked subagent lights up with
a ring (or a dashed "new" circle when learning starts); then it collapses into the one live progress line.
About 1.5 s, plays once per order. SVG + CSS only. `prefers-reduced-motion`: final state at once.
One `role="status"` line: "<agent> agent picked subagent <name>" or "<agent> agent starts learning".
Input is ids and names only (agent list, picked agent id, subagent list, picked subagent id or "new");
never a session value, never order text beyond what the user typed into the chat.

### 3.3 Light and dark mode

Web and side panel. Colour tokens on `:root` in `apps/web/src/app/hallmark.css` and
`apps/extension/static/hallmark.css`; today dark is the default and light is `data-theme="light"`: keep
that attribute, add `data-theme="dark"` and a "system" mode that follows `prefers-color-scheme`. Settings
page: Light / Dark / System, stored in the browser (`localStorage`, wrapped in try/catch; no flash: a tiny
inline script in the root layout sets the attribute before paint). Every component (avatars, chips,
cards, dispatch animation) uses tokens only. WCAG AA (4.5:1 text, 3:1 large text and UI) in both.

### 3.4 Ask VCFO ports (source read-only; port to TypeScript + hallmark tokens, no Tailwind classes)

| # | Take | From | Into |
|---|---|---|---|
| a | NDJSON status stream over `ReadableStream`, client reader that handles split lines, pulse dot, `aria-live` | `app/api/ask/chat/route.ts`, `src/hooks/ask/ask-api.ts` (`streamChat`), `src/components/ask/AskThread.tsx` | new `apps/web/src/app/api/chat/stream/route.ts` (auth + RLS like other routes) that streams run status lines and dispatch events; feeds the live progress line (brief 2.6) and §3.2. Server actions stay for writes |
| b | Mascot motion craft: blink, idle look, "thinking" pulse | `src/components/ask/Visor.tsx`, `ask-avatar.css` | Orchesh mascot only (CSS); the VCFO visor robot is NOT copied |
| c | Composer keys: Enter sends, Shift+Enter new line, "/" focuses the box, Esc leaves it | `AskComposer.tsx`, `AskLauncher.tsx` | Home order box and side panel; "/" ignored while typing in another field |
| d | Empty state: mascot + up to 4 suggestion cards | `AskFullPage.tsx` | Home, when no order is in progress: top saved subagents (by recent runs) then examples |
| e | Thumbs up / down with a fixed reason list | `AskAnswerCard.tsx`, `app/api/ask/feedback` | `result` card; new table via the `add-migration-rls` skill (user id, run id, up/down, reason code; no free text); never sent to the AI |
| f | Upload progress chips | `src/components/ask/drop/DropProgress.tsx` | existing chat uploads |
| g | Ghost cursor | `src/components/ask/fill/GhostCursor.tsx`, `LiveFillPlayer.tsx` | extension overlay in the run tab: before each act, a small cursor glides to the target's box; the message carries only a rectangle; off under reduced motion; never drawn over a gate (R4) control |
| h | Card look: spacing, chips, step track, a badge "saved subagent" vs "learning" | `src/components/ask/visuals/blocks/*`, `AgentRunBlock.tsx` | restyle the 8 kept cards with tokens |

Not taken: history drawer, float/dock panel, changesets, memory, connectors, agent loop, print page.

## 4. Acceptance (all must hold at the end)

1. Gate green. `grep -c "// shortcut:"` in code equals the open rows in `docs/log/SHORTCUTS.md`.
2. A test scans `packages/shared/src/terms.ts` (and side panel strings) for the banned words of §2.
3. `grep -rniE "commander|officer|soldier" apps packages prompts` finds no user-facing string.
4. Token test: every colour token has a light and a dark value; listed text/background pairs pass AA.
5. Dispatch test: the component's props type has no value field; reduced motion renders the final state.
6. Stream test: the NDJSON reader joins a line split across two chunks and skips a bad line.
7. Brief §8 checks for stages 1, 2, 3 that can run without a browser pass as tests; the ones that need
   the owner's browser are listed in `loop/PROGRESS.md` for the owner.
8. `pnpm evals` result equals the `fix-kit-v3` baseline (two case files invalid there already).
