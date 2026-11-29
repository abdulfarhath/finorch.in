# Fix plan: lane B

Parallel lane of the UI refresh loop. Worktree `~/Documents/orchesh/orchesh-lane-b`, branch
`loop/lane-b`. The orchestrator merges this branch into `loop/ui-refresh`; never merge or rebase yourself.
The loop takes the first open item. One item per turn. No milestone stops (D-122).

Ledger ids for this lane: decisions D-140 to D-149, shortcut rows 240 to 249. Never use another id.
Stay inside the files your item needs. Do not edit `packages/shared/src/terms.ts`, `enums.ts`,
`apps/web/src/app/(app)/chat/actions.ts` or `SideNav.tsx` (the main lane owns them).
Record each turn in `loop/PROGRESS.md` as usual.

## Lane B: mascot assets, theme, standalone ports (spec: SPEC-2-ui.md §3.1, §3.3, §3.4)

- [x] 5.1 `fix-kit/design/avatars/mascot.py` from `docs/avatar-refactor/mascot-options/gen.py` (`head_tab`, badges, glyphs, palette): writes orchestrator, agent x6, helper x4, `index.json`, sheet. Move `avatar.py` and the old SVGs to `fix-kit/reference/old-avatars/`. Copy outputs to `apps/web/public/avatars/` and `apps/extension/static/avatars/`. Log the mascot pick (owner chose option b on 2026-11-30) as a decision row. Test: `index.json` lists 11 files and each exists in both app folders.
- [ ] 6.4 Light/dark tokens: every colour a token with light and dark values; `data-theme` light/dark plus system; no-flash inline script in the root layout; same tokens in the extension's `hallmark.css`. Test: token test of §4.4 (every token has both values, AA pairs pass).
- [ ] 6.5 Settings: Light / Dark / System choice (localStorage in try/catch). Test: the theme helper maps each choice to the right attribute and survives a throwing storage.
- [ ] 8.1 (a) NDJSON stream route `apps/web/src/app/api/chat/stream/route.ts` + client reader; drives the live line and the dispatch event. Test: reader joins a split line and skips a bad one; route refuses without a session.
- [ ] 8.6 (f) Upload progress chips in chat uploads. Test: progress reducer.
- [ ] 8.7 (g) Ghost cursor overlay in the run tab (extension). Test: the message carries a rectangle only; no cursor for a gate control; none under reduced motion.
