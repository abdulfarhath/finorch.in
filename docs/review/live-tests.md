# Live real-site tests (lane/live-tests, 10 Dec 2026)

Owner's order: test FINORCH on real public websites from the cloud, with harmless tasks, then fix what fails.
Never buy, pay, place orders, sign up, delete, post publicly, change settings or solve captchas.

## How to run

```
scripts/live/run.sh                                   # all cases
LIVE_CASES=wikipedia-fact,docs-three-pages scripts/live/run.sh
```

Needs `ANTHROPIC_API_KEY` in the environment (the harness adds it for the demo user through Settings › api key; it
is never printed). Report: `docs/review/live/<date>.md`; raw data and screenshots: `.data/live/<time>/` (not in git).

What one run does: Postgres up (docker if its daemon runs, else the local service), `pnpm db:migrate`, `pnpm db:seed`,
server.ts on a free port with `ORCHESH_DEV_AUTH_BYPASS=1`, the extension built for that port, Chromium (Playwright,
falls back to the container's `/opt/pw-browsers/chromium`) with the extension and the container's proxy, the side
panel opened by the toolbar action, zero-click pairing, then per case: a new chat, the order typed in `#order`
(the app's own `giveOrder`), and a watch of runs, run_steps, gate_events, chat cards and ai_usage until done, stuck
(no progress 90 s), failed or the case's time limit. Free mode stays ON.

Owner presses the harness makes (`policy.ts`): allow a site the case names, start learning. Never Yes / Send /
Submit / Pay, never a card that mentions a gate (captcha, OTP, sign-in, payment, card, PIN, DSC/EVC). A route guard
aborts cart, checkout, payment and sign-in requests and fails the case (`cases.ts`).

## Cases

YouTube play a song; Wikipedia population of Hyderabad; Amazon.in and Myntra running shoes under 3000 (compare, no
cart); weather in Hyderabad; BBC top 3 headlines; httpbin form filled but not submitted; three linked Node.js docs
pages; MDN `<dialog>`; Wiktionary "serendipity".

## First run in the cloud (9-10 Dec 2026)

- Plumbing: all green up to the first model call (DB, migrate, seed, app, extension id, side panel, pairing).
- No `ANTHROPIC_API_KEY` in the container, so every model call fails with KEY_FAILED.
- The environment's network policy (Limited: package managers + fonts) refuses every test site except nodejs.org
  (`net::ERR_TUNNEL_CONNECTION_FAILED`, proxy 403). api.anthropic.com is reachable (401 without a key).
- Result: 0 of 10 passed: 9 blocked by the network, 1 (docs-three-pages, nodejs.org) blocked at the first model call.

## Found and fixed

- **L1 (I8, a false promise).** With the model unreachable (no key, a cap, the API down) a first order got two
  replies: the router's error card ("Add your Anthropic API key...") and then the brain's fallback "I could not think
  about that just now, so I start your task as you wrote it", while nothing started. Cause: the brain's fallback
  words were posted whatever the start effect did. Fix: `firstOrder` reports `failed` when it ends on an error card
  (router failure or the personal-data refusal) and the start effect replaces the brain's words with nothing; a start
  that does start keeps them. Bench: `live-real-sites.bench.ts` (fails before the fix).

## What the owner must do before the next run

1. Add `ANTHROPIC_API_KEY` as an environment variable of the cloud environment `agents_prototype` at claude.ai/code
   (environment settings).
2. In the same environment's Network access, add the test sites under Allowed domains (keep "Allow package
   managers" ticked): www.youtube.com, en.wikipedia.org, www.amazon.in, www.myntra.com, weather.com, www.bbc.com,
   httpbin.org, developer.mozilla.org, en.wiktionary.org (plus the sites' asset hosts, e.g. i.ytimg.com,
   m.media-amazon.com, upload.wikimedia.org; or pick a broader access level).
3. Rerun the scheduled task.

## Review (opus, mutation proofs) and what was fixed

- HIGH: Amazon's Add to Cart / Buy Now (`/gp/product/handle-buy-box`) and Myntra's cart API were not blocked: now blocked, with tests.
- HIGH: a press could land on another button than the one checked (index race): presses now go by a per-button id and are re-checked at the click.
- MED: rule-card words with underscores, plurals or synonyms ("add_to_cart", "make payments", "Log on") slipped the gate-word check: words are split on non-letters and plural / -ing forms count.
- MED: a site's own service worker could answer requests the route guard never sees: page service workers are blocked, and a self-test proves the guard at every start.
- MED: a pass could come from the plan or the order echoed back: the verdict reads only the final answer card and needs a model answer with output.
- MED: a side task whose router call failed left the live run parked with nothing new: park and start now roll back together (bench row `live:L1-side-task-that-cannot-start-parks-nothing`, mutation caught).
- LOW: reading a page named "Pay" no longer counts as paying (only writes do); `mentionsHost` refuses shared suffixes (co.in, github.io) and look-alikes; gate tests name the host so only the gate word refuses them; the unreachable personal-data flag was dropped.
