# CARRY_OVER.md — facts from the owner's test session on 2026-11-23 (read after FIX.md step 1)

The owner ran the first build on their laptop before this fix. These facts are verified. Keep them true.

## 1. This machine

| Fact | Detail |
|---|---|
| Not a throwaway VM | This is the owner's laptop. Stay inside this repo. Read no file outside it. Print no secret from `.env`. |
| Git | Branch `fix-kit-v3`. Commit after each item as `FXn.m: <what>`. Never push. Never switch branch. |
| App | Do not start the dev server, the simulator, tests or evals. `pnpm typecheck && pnpm build` only. |
| Database | Local Postgres in docker compose (`orchesh`). Write migrations and seed code. You may run `pnpm db:migrate` and `pnpm db:seed` on this local dev database when an item says migrate or reseed (FX1, FX9.2), so the owner can open the app after the fix. The current data is test data and may be dropped. |
| Port | `.env` has `PORT=3100`, `APP_URL=http://localhost:3100`. The extension is built with `APP_URL=http://localhost:3100 pnpm --filter @orchesh/extension build` into `apps/extension/dist` (loaded unpacked in Brave; no manifest `key`, so do not move that folder). |

## 2. Code added today that must survive (DECISIONS F-20: do not rebuild what works)

| Thing | Where | Rule |
|---|---|---|
| Dev login bypass (A-86) | `apps/web/src/lib/dev-auth.ts`, used in `session.ts`, `proxy.ts`, `server.ts`; `ORCHESH_DEV_AUTH_BYPASS=1` in `.env` | Keep it working on every new page and route: all server code gets the user through `requireUser` / `withRequestUser`. It resolves the seeded demo user by `CANARY.CANARY_DEMO_USER_EMAIL`, so the seed (FX1.4) must keep that user. Refuses to run in production. |
| Large model and tool choice (A-87) | `packages/ai-proxy/src/call.ts`, `prompts.ts` | `claude-sonnet-5-5` rejects forced `tool_choice` (`tool` and `any`) with HTTP 400. Large-model prompts must use `tool_choice: auto` + `disable_parallel_tool_use`, with the one "call the tool now" retry. Today this is switched by `extended_thinking: true` in the prompt front matter. The new kit prompts (`explorer.md`, `recipe-writer.md`, `legality.md`, any other large one) must take the same path: check their front matter after FX0.2 and make the switch depend on the model class if the front matter differs. Small-model prompts keep the forced tool. |
| AI failure log | `call.ts` `logFailure()` | One line per failed call: purpose, model, status, error type. Never the key, headers or body. Keep. |
| Extension allow-list refresh | `apps/extension/src/background.ts` | The service worker must read the allowed sites fresh at each training / run / demo start and on `permissions.onAdded`. A cached list caused "no tab" for every start. Keep this in the new `start` message path (FX5.3). Keep the distinct start errors (`no_hosts`, `no_tab`, `no_recorder`, `binds_failed`) or their new equivalents. |
| Automatic site check (A-88) | `apps/web/src/lib/site-check.ts`, `apps/web/src/app/api/site-check/route.ts`, `legality.ts` (`discoverTermsUrl`) | When a link or a new site appears, the app finds the terms page itself and shows `rule_confirm`. Reuse it for the training start "new site -> rule_confirm first" (TRAINING_LOOP §2, FX7.3). Never re-check a host whose rule is confirmed. |
| Monthly token limit | demo user `users.settings.monthlyTokenLimit` = 2,000,000 | Keep a high value in the seed. |

## 3. What the owner hit (do not repeat)

| Problem | Lesson for the fix |
|---|---|
| The owner typed "order on myntra a pant" and was sent to a recorder page. He did the whole task by hand, and the checker blocked the recipe. | This is mistake W1. After the fix, the teach card must offer **start training** first, and the AI must do the steps in the user's tab. |
| A free-text value ("pant") could not be used because every typed value had to match a client profile field. | In training, a value that is not in the session is an `ASK` (`missing_data` card), saved to the session under a name the explorer gives. A typed value must never block the run. |
| A new skill could not act (autonomy "suggest"). | No autonomy levels (F-09). A saved soldier replays at once. |
| The recipe writer got a GST field map for a shopping site. | Nothing GST-specific may be hard-wired into the general path. Value names come from the session. |
| One error text covered many failures. | Each failure the user can see says which step failed, in plain words. |
| Test site | The owner tests on `www.myntra.com` (rules for `www.myntra.com` and `myntra.com` are confirmed, action `*`, verdict allow). Keep these two rules in the seed so the first training test needs no rule step. Non-government sites must work in training without the government flag. |

## 4. Session size

Do up to 3 items per session (FIX.md step 8). For FX5.x and FX4.1 do fewer if an item is large: a finished, committed item is better than three half items. Never leave the tree with a failing `pnpm typecheck` at the end of a session; if you run out of room, stub with `// shortcut:` and say so in your report.
