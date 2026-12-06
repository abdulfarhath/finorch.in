# Decisions

Every major choice the spec did not make. The owner reads this at each milestone.

| # | Date | Choice | Reason | How to undo |
|---|---|---|---|---|
| 1 | 2026-12-06 | The explorer table builder (`explorerTable`) and the page guard live in `@orchesh/ai-proxy` (new dep on `@orchesh/snapshot`), not in `@orchesh/snapshot` | The guard needs ai-proxy's `flagInjection`; snapshot must stay free of ai-proxy. Explorer eval cases make no AI call (the check is the table code builds; `zExploreAct` stays in apps/web) | Move `page-guard.ts` back to apps/web, drop the dep + lockfile lines, drop the explorer branch in evals |
| 2 | 2026-12-06 | Reach bench: "found" = a snapshot control at the element or inside it, never around it; page walk moved from `sigs.ts` to `walk.ts` (shared, same steps) | A click on an outer row never reaches an inner click handler (chat fixture); one walk keeps sigs and bench on the same pages | Inline `walk.ts` back into `sigs.ts`; widen `found` in `bench/reach.ts` |
| 3 | 2026-12-06 | M12.2: `fromDom` takes an optional `isPointer` hook; only a `row` / `gridcell` / `listitem` that sets `cursor:pointer` itself becomes a row button (markup name), not any pointer element | The bench's only miss (read from the fixtures, no sim run) is the chat cell; a generic pointer card would hide its text behind one markup name. Page signatures change on pages with such cells | Drop the third `fromDom` argument in `apps/extension/src/page/snapshot.ts` and `bench/reach.ts` (dom.ts then behaves as before) |
