# FINORCH

FINORCH (old name: Orchesh) is AI agents that do tasks on websites for you, finance first (CA firm work on
portals). You give an order in plain words. The AI works in your own browser tab through the FINORCH extension.
Code types the real values; the AI only names them (`session.pan`). You do every gate: captcha, OTP, Aadhaar,
DSC/EVC signing, payment. The first time, the AI learns the task and saves each working step. Next time, the saved
subagent replays it with few or no AI tokens.

New Claude session or new developer: read `CLAUDE.md` first. Today's state: `docs/STATUS.md`.

## Words

| Word | Meaning |
|---|---|
| FINORCH | The main agent. You chat with it and give orders. |
| Agent | A group of subagents for one area (one site or one kind of work). |
| Subagent | One saved task: checked steps for a site. It replays with few tokens. |
| Helper | An internal AI role (explorer, resolver, router, recipe tidy). |
| Learning run | The first time a task is done. The AI does the steps in your tab; each working step is saved. |
| Run | A replay of a saved subagent. |
| Your turn | A step only you may do (captcha, OTP, payment, signing). |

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

After every rebuild, reload the extension on its card, then reload the app tab: it pairs again by itself (also after a browser restart or the 30-minute idle logout). FINORCH still acts only on sites with a confirmed site rule, in the run's own tab. More (permissions, many PCs, revoke): `apps/extension/INSTALL.md`.

## First test (simulator, no real site)

1. Start the simulator: `pnpm sim` (port 4000). Test values (user name, password, captcha) are `SIM` in
   `apps/simulator/src/pages.ts`. They are synthetic.
2. In the chat give an order with the URL, for example `open http://localhost:4000/lite/login and fill the form`.
   A new site first shows an allowed-site card: confirm it once.
3. FINORCH fills the user name and the saved password (or asks you once for it). You type the captcha and press Login.
4. It fills steps 1 to 3 and asks "Click Submit?". Press Yes: it clicks Submit.
5. At the end you see a summary and a result card with a name field. Press Save.
6. Give the same order again. The saved subagent replays it with far fewer tokens.

The AI never sees a real value. Payment, OTP, captcha and signing are always yours.

## Government portals: `ORCHESH_GOV_AUTOMATION`

| Value | Meaning |
|---|---|
| `off` (default) | `*.gov.in` and `*.nic.in` get Prepare + check only: a field sheet with Copy buttons, no automated typing. |
| `fill` | The AI may fill on those sites. Gates and final submit stay yours. Turn on only after a positive written legal opinion. The old value `on` is read as `fill`. |

Non-government sites work in training with either value.

## Folders

| Path | What it is |
|---|---|
| `apps/web` | Next.js app, API, WebSocket server (`server.ts`), run engine, chat brain |
| `apps/extension` | MV3 extension: side panel, value-blind snapshot, executor, gates. Guide: `INSTALL.md` |
| `apps/simulator` | Synthetic test portal (`/lite/*` and a REG-01-like flow), evals, e2e |
| `packages/` | `shared`, `db`, `snapshot`, `resolver`, `ai-proxy`, `vault` |
| `prompts/` | Runtime prompts and tool schemas |
| `infra/`, `Dockerfile` | AWS CDK app (written, not deployed) |
| `docs/` | `STATUS.md`, `product/` (plan), `design/` (logo, avatars), `log/` (decisions, shortcuts) |
| `specs/`, `loop/` | Specs and the build loop (`loop/fix_plan.json` is the plan) |
| `archive/` | Old kits, reports and designs. History only |

## Test

| Command | What it does |
|---|---|
| `pnpm typecheck` | TypeScript check of every package |
| `pnpm test` | All unit tests (`*.test.ts`, about 620) |
| `pnpm lint` | ESLint |
| `pnpm build` | Build every package (the web build needs network for Google Fonts) |
| `pnpm evals` | Eval runner (dry run without an API key) |
| `./loop/gate.sh` | typecheck + lint + test + build, one build at a time |

## Troubleshooting

| You see | Try |
|---|---|
| Extension says "no tab" | The site has no confirmed site rule or no tab of it is open. Confirm the rule, open the site in a tab, start again. Training and replays with a known start page open the tab themselves. |
| Extension says "not granted" | Only in an `ask` build: click Allow for the site in the side panel (Allowed sites), then press start (or **try again** on the card) again. A developer build (`all`) never says this. |
| Extension says "not paired" | Reload the app tab: it pairs by itself. If the line at the bottom of the page says "could not pair: …", it says why. Manual fallback: Settings, Extension devices, Pair a device. |
| Line says "the app is set to a different extension id" | A FINORCH extension answers this app, but not the id in `.env`. Copy the id from `brave://extensions` into `EXTENSION_ORIGIN=chrome-extension://<ID>`, restart `pnpm dev`. |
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
