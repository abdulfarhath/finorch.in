# FINORCH (was Orchesh) — v3 run guide

FINORCH helps CA firm staff fill forms on portals, in their own browser. You give an order in plain words. The AI works in your browser tab. Code types the real values. You do every gate (login, captcha, OTP, Aadhaar, DSC, EVC, payment, final submit).

**Honest status:** the v3 fix was built with `pnpm typecheck` and `pnpm build` only. No tests, no evals, no app run. Treat the first run on your laptop as the first real test (checklist below).

## What it is

| Word | Meaning |
|---|---|
| Commander | The chat. You give an order ("order on myntra a pant"). It finds the right officer and soldier, or offers training. |
| Officer | A group of soldiers for one area (for example one site or one kind of work). |
| Soldier | One saved task: a list of checked steps for a site. A saved soldier replays at once (no autonomy levels). |
| Session | One piece of work: its values (encrypted), files and runs. Deleted after `session_retention_days` (default 90). |
| Training | The first time you give a task nobody knows. The AI does the steps in your tab and each working step is saved at once. |
| Replay | The same order again. The saved steps run with no AI calls while the pages are unchanged. |
| Gate | A step only you may do. The AI stops and shows "your turn". |

The AI never sees a real value. It names `session.pan`; code types it.

## Requirements

| Need | Version / note |
|---|---|
| Node.js | 22 or newer |
| pnpm | 10.34.5 (`corepack enable`) |
| Docker + Docker Compose | runs Postgres 17 (`docker-compose.yml`) |
| openssl | to make dev secrets |
| Chrome, Edge or Brave | 116 or newer. Brave works like Chrome. |
| Anthropic API key | yours; added in the app, never put in `.env` |
| Network at build time | the web build fetches Google Fonts |

## First run

| # | Do | Notes |
|---|---|---|
| 1 | `cp .env.example .env` | then make secrets, below |
| 2 | `docker compose up -d` | Postgres on `localhost:5432`, user `orchesh` |
| 3 | `pnpm install` | |
| 4 | `pnpm db:migrate` | prints `migrations applied` |
| 5 | `pnpm db:seed` | makes the demo user and demo data |
| 6 | `pnpm dev` | open `APP_URL` from `.env` (the port is `PORT`) |

Make the secrets (macOS: `sed -i ''`):

```bash
sed -i "s|^LOCAL_MASTER_KEY=.*|LOCAL_MASTER_KEY=$(openssl rand -base64 32)|" .env
sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|" .env
sed -i "s|^RUN_JWT_SECRET=.*|RUN_JWT_SECRET=$(openssl rand -base64 48)|" .env
```

`LOCAL_MASTER_KEY` must decode to 32 bytes. If you lose it, stored values cannot be read: drop the database and seed again. Set `PORT`, `APP_URL` and `BETTER_AUTH_URL` to the same port (for example 3100).

### Dev login bypass

| Item | Detail |
|---|---|
| Flag | `ORCHESH_DEV_AUTH_BYPASS=1` in `.env` |
| Effect | Every request is the seeded demo user (`demo@example.invalid`). No sign-in page. Needs `pnpm db:seed`. |
| Real sign-in again | Remove the line (or comment it), restart `pnpm dev`. Sign in with `demo@example.invalid` / `orchesh-demo-dev` (dev only), or sign up. |
| Safety | The server refuses to start with the flag in production. Delete `apps/web/src/lib/dev-auth.ts` and its callers before any deployment. |

### Add the API key

Open Settings, then Anthropic API key. It is tested before it is saved, then stored encrypted. Models come from `MODEL_SMALL` / `MODEL_LARGE` in `.env`; restart after a change. A monthly token limit applies (Settings, usage).

### Session retention

`session_retention_days` lives in `users.settings` (JSON, key `sessionRetentionDays`, default 90). There is no field for it in the app yet. One job (`retention`, every `JOB_RETENTION_MINUTES`, default 1440) deletes a session, with its values, files, runs and evidence, this many days after its last change. A session with a live run is skipped. The delete button on a session page does the same full delete.

## Build and load the extension

```bash
APP_URL=http://localhost:3100 pnpm --filter @orchesh/extension build
```

Use your own `APP_URL` (same as `.env`). The output is `apps/extension/dist`.

| # | Do |
|---|---|
| 1 | Open `chrome://extensions` (Brave: `brave://extensions`, Edge: `edge://extensions`). Turn on Developer mode. |
| 2 | Load unpacked, pick `apps/extension/dist`. Do not move that folder: the extension ID depends on its path. |
| 3 | Copy the ID. In `.env` set `EXTENSION_ORIGIN=chrome-extension://<ID>`. Restart `pnpm dev`. |
| 4 | Open the app (signed in, or with the dev login bypass) in the same browser and reload the tab. The app pairs the extension by itself (a quiet line at the bottom of the page says "Extension connected"). Fallback: in the side panel choose Open pairing page and type the code. |
| 5 | Nothing to allow per site in a developer build: a localhost `APP_URL` builds with site access `all` (D-96), so the browser grants https sites at install and the side panel only lists the sites from your site rules. A non-localhost build defaults to `ask` (click Allow per site in the side panel); set `ORCHESH_EXT_SITE_ACCESS=all` or `ask` to choose. |

After every rebuild, reload the extension on its card, then reload the app tab: it pairs again by itself (also after a browser restart or the 30-minute idle logout). Orchesh still acts only on sites with a confirmed site rule, in the run's own tab. More (permissions, many PCs, revoke): `apps/extension/INSTALL.md`.

## First training test (normal site)

1. In the command deck (chat) type an order for a site you allowed, for example `order on myntra a pant`.
2. No soldier exists, so a teach card appears. Click **start training**. The start page comes from the card, from a URL in the order, or from a confirmed site the order names (`myntra` -> `https://www.myntra.com/`); the extension opens it in a new tab. (A new site first shows a rule card: confirm it once and training starts by itself, D-97.)
3. The AI works in your tab. Each step that works shows "done, saved" on the run page (`/runs/<id>`) and in the side panel.
4. When it needs a value it does not have (for example the search text "pant"), a card in the chat asks you; the value is saved to the session under the name the AI gave, and the run goes on by itself. The AI only ever sees the name.
5. At a gate (login, OTP, captcha, payment, submit) the AI stops. You act, then Continue. If it is stuck 3 times, do one step yourself; it is saved and the AI goes on.
6. At the end a save card shows the placement. Click **save and sign**. The soldier is listed under its officer.
7. Give the same order again. It replays the saved steps.

Other buttons on the teach card: **upload a guide** (text hints for the AI) and **i will show you** (a `demo` run: you do the task, the extension records it, the recording becomes a draft soldier with the same save card). A training run stops at 60 steps or at its token cap (`users.settings.runTokenCap`, default 120,000; no field in the app yet).

## Government portals: `ORCHESH_GOV_AUTOMATION`

| Value | Meaning |
|---|---|
| `off` (default) | `*.gov.in` and `*.nic.in` get Prepare + check only: a field sheet with Copy buttons, no automated typing. |
| `fill` | The AI may fill on those sites. Gates and final submit stay yours. Turn on only after a positive written legal opinion. The old value `on` is read as `fill`. |

Non-government sites work in training with either value.

## Owner's test list (A1 to A8)

Tick when you have seen it work.

- [ ] A1. An order for an unknown task shows the teach card with **start training** first.
- [ ] A2. After start, the AI opens the site in your tab and acts without you doing the steps.
- [ ] A3. Each successful step shows in the run as "done, saved" at once.
- [ ] A4. Login, OTP or submit stops the AI and shows "your turn".
- [ ] A5. AI stuck 3 times, you do one step, it is saved, the AI goes on.
- [ ] A6. At the end the save card shows the placement; save and sign lists the soldier under the officer.
- [ ] A7. The same order again replays with 0 AI calls on unchanged pages.
- [ ] A8. No real value appears in any AI request (canary check).

## Where things live

| Path | What it is |
|---|---|
| `apps/web` | Next.js app, API routes, WebSocket server (`server.ts`), run engine (`src/lib/engine`), jobs (`src/lib/jobs`) |
| `apps/extension` | MV3 extension: side panel, value-blind snapshot, executor, gate detector. Guide: `INSTALL.md` |
| `apps/simulator` | Synthetic test portal and eval runner (dev tools) |
| `packages/shared` | Enums, zod schemas, message contracts, UI words |
| `packages/db` | Drizzle schema, SQL migrations, RLS, sessions (`work-sessions.ts`), seed |
| `packages/vault` | Key provider and blob store |
| `packages/ai-proxy` | The only path to Claude: key, caps, scan, `ai_usage` rows |
| `packages/resolver`, `packages/snapshot` | Step to element resolver; page snapshot |
| `prompts/` | Runtime prompts and schemas |
| `fix-kit/` | The v3 fix kit: decisions, plan, training loop, progress |
| `AUDIT.md`, `docs/log/DECISIONS_LOG.md`, `docs/log/SHORTCUTS.md` | Audit, choices made during the fix, known shortcuts |
| `infra/`, `Dockerfile` | AWS CDK app (written, not deployed) |

Root scripts: `pnpm dev`, `pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm sim`, `pnpm evals`.

## Troubleshooting

| You see | Try |
|---|---|
| Extension says "no tab" | The site has no confirmed site rule or no tab of it is open. Confirm the rule, open the site in a tab, start again. Training and replays with a known start page open the tab themselves. |
| Extension says "not granted" | Only in an `ask` build: click Allow for the site in the side panel (Allowed sites), then press start (or **try again** on the card) again. A developer build (`all`) never says this. |
| Extension says "not paired" | Reload the app tab: it pairs by itself. If the line at the bottom of the page says "could not pair: …", it says why. Manual fallback: Settings, Extension devices, Pair a device. |
| Line says "the app is set to a different extension id" | An Orchesh extension answers this app, but not the id in `.env`. Copy the id from `brave://extensions` into `EXTENSION_ORIGIN=chrome-extension://<ID>`, restart `pnpm dev`. |
| Line says "extension not found in this browser" | No extension built for this app address is loaded here. Build it with the same `APP_URL`, load `apps/extension/dist` unpacked, reload the tab. |
| Line says "the extension is an older build" | Rebuild the extension and reload it at `brave://extensions`. |
| The AI does nothing, or an error card | Read the server log of `pnpm dev`: one line per failed AI call (purpose, model, status, error type). Check the API key in Settings and `MODEL_SMALL` / `MODEL_LARGE`. |
| "Token limit" message | The monthly limit is used up. Raise it in Settings (usage) or wait for the new month. |
| `pnpm build` fails fetching fonts | The build needs network for Google Fonts. Connect and build again. |
| Cannot sign in | With the bypass flag on there is no sign-in. Without it, use the demo login above after `pnpm db:seed`. |
| Seed or migrate errors | Is `docker compose up -d` running and `.env` copied? |

## Safety

- Use no real client data. Use only the seeded demo data and sites you may test on.
- `ORCHESH_GOV_AUTOMATION` stays `off` until a written legal opinion.
- Do not deploy or hand the extension to a firm before the owner items are done.
- Dev secrets and the demo password are for this laptop only.
