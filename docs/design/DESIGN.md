# design/ — everything the builder needs to see

Updated 1 Dec 2026 for DECISIONS F-21. The military look (commander shield, officer hexagon, soldier circle,
ring colour per state) is gone. The old generator and its 61 SVGs are in `pre-cleanup-2026-12-06:archive/fix-kit-v3/reference/old-avatars/`.

| Path | What | Origin |
|---|---|---|
| `css/hallmark.css` | First approved stylesheet; the live tokens are now in `apps/web/src/app/hallmark.css` and `apps/extension/static/hallmark.css` (light + dark per token) | Owner's "Home · Hallmark (Lumen)" screen |
| `css/screens.css` | Additions for tables, tabs, side panel, sign in | Made for the v3 screens |
| `avatars/mascot.py` | Generator: `orchestrator.svg`, `agent-<palette>.svg` × 6, `helper-<name>.svg` × 4, `index.json` | Tab head, option b on `pre-cleanup-2026-12-06:archive/history/avatar-refactor/design-canvas/Mascots.dc.html` (owner, 30 Nov) |
| `avatars/svg/` | Output of `mascot.py`; copied to `apps/web/public/avatars/` and `apps/extension/static/avatars/` | — |
| `avatars/avatar-sheet.html` | All avatars at 32, 48, 96 px on one page | — |
| `screens/*.html`, `screens/png/*.png` | **Superseded** v3 screens (command deck, officers, soldier, save soldier, session, teach). Background only | Fixed plan v3 |
| `lumen-design-system/` | The later Lumen design system (tokens, README, components) | Owner's design system artifact |

Current layout references: `pre-cleanup-2026-12-06:archive/history/avatar-refactor/vcfo-export/Agents.dc.html` (agents page; its visor head is
NOT used), `pre-cleanup-2026-12-06:archive/history/avatar-refactor/design-canvas/Dispatch.dc.html` (dispatch animation), and `docs/product/UI.md`.

## Conflicts

| Topic | Use | Lumen design system |
|---|---|---|
| Avatars | Yes: Orchesh mascot, agents, helpers; subagent circles | "No mascots or avatars" → **ignore** |
| Words | Orchesh / agent / subagent / helper (`docs/product/UI.md` §5) | — |
| Buttons | Pill radius | 10 px radius → use **pill** |
| Colours | Tokens only, light and dark, WCAG AA in both | Same palette → fine |
| Status in words, one primary button per view, hairlines | Yes | Yes |

## Avatar parts

```
 head      tab head (browser-tab outline, two eyes)   Orchesh: no badge
 badge     agent: round, in the agent's colour + glyph   helper: square, slate
 subagent  flat circle in its agent's colour, acronym or glyph, no head
 state     not in the avatar: status dot + chip; eyes blink only while working (off under reduced motion)
 colour    gst · shopping · reports · hr · sand · cyan (agentPalette)
```
