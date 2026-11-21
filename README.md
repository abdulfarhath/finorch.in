# Orchesh

Orchesh helps CA firm staff fill government and other portal forms for many clients, in their own browser.
The AI only sees page structure and labels; code types the real values, and a human does every gate (login, captcha, OTP, DSC, EVC, payment, submit).

This guide runs it on one laptop with synthetic data. Nothing here talks to a real portal.

## Prerequisites

| Tool | Version | Where it is set |
|---|---|---|
| Node.js | 22 or newer | root `package.json` `engines` |
| pnpm | 10.34.5 (`corepack enable` picks it up) | root `package.json` `packageManager` |
| Docker + Docker Compose | any recent | runs Postgres 17 (`docker-compose.yml`) |
| openssl | any | to make dev secrets |
| Chrome or Edge | 116 or newer | extension `minimum_chrome_version` |

Ports used: `5432` (Postgres), `3000` (app + WebSocket), `4000` (simulator).

## Setup, in order

### 1. Environment file

```bash
cp .env.example .env
sed -i "s|^LOCAL_MASTER_KEY=.*|LOCAL_MASTER_KEY=$(openssl rand -base64 32)|" .env
sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$(openssl rand -base64 32)|" .env
sed -i "s|^RUN_JWT_SECRET=.*|RUN_JWT_SECRET=$(openssl rand -base64 48)|" .env
```

- On macOS use `sed -i ''` instead of `sed -i`.
- `LOCAL_MASTER_KEY` must decode to exactly 32 bytes (`packages/vault/src/keys.ts`). It encrypts the vault. If you lose it, the seeded data cannot be decrypted; drop the database and seed again.
- Every script (`pnpm dev`, `db:migrate`, `db:seed`, `sim`, the extension build) reads this one root `.env`.
- Leave `ORCHESH_GOV_AUTOMATION=off`, `KEY_PROVIDER=local` and `BLOB_STORE=local`.
- `EXTENSION_ORIGIN` is filled in at step 7.

### 2. Database

```bash
docker compose up -d
```

Postgres listens on `localhost:5432` with user `orchesh` / `orchesh_dev`, database `orchesh` (matches `DATABASE_URL`).

### 3. Install

```bash
pnpm install
```

### 4. Migrate

```bash
pnpm db:migrate
```

This applies `packages/db/migrations` as the owner role. It also turns on login for the `orchesh_app` and `orchesh_jobs` roles, with the passwords taken from `APP_DATABASE_URL` and `JOBS_DATABASE_URL`. It prints `migrations applied`.

### 5. Seed demo data

```bash
pnpm db:seed
```

It creates 1 demo user, 4 agents with sub-agents, 5 synthetic "canary" clients (client 5 has no consent, so runs for it are blocked) and a `gst.gov.in` site rule set to `human`. It prints the login:

| Email | Password |
|---|---|
| `demo@example.invalid` | `orchesh-demo-dev` |

Dev only. The demo user has no MFA; turn it on at Settings → Security if you want to try it. Running the seed again does nothing once the demo user exists. It also seeds the skill GST › Registration (REG-01), written against the simulator, at autonomy `suggest`, signed on the demo user's behalf (dev only).

### 6. Start the app

```bash
pnpm dev
```

This runs the custom server `apps/web/server.ts` (Next.js plus the extension WebSocket at `/ws`, on one port). Open `http://localhost:3000` and sign in.
Sign-up also works; the email verification link is printed in this terminal (no mail sender in dev).

### 7. Build and load the extension

```bash
pnpm --filter @orchesh/extension build
```

The build reads `APP_URL` from `.env` (default `http://localhost:3000`) and writes `apps/extension/dist/`.

1. Open `chrome://extensions` (Edge: `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick `apps/extension/dist`.
4. Copy the extension ID (32 letters a–p) from the card.
5. In `.env` set `EXTENSION_ORIGIN=chrome-extension://<that ID>`.
6. Stop `pnpm dev` (Ctrl+C) and start it again.

The server rejects every extension request and WebSocket from any other origin. The unpacked manifest has no `key`, so the ID depends on the folder path. Keep loading the same `dist` folder; after a rebuild, press the reload button on the extension card.

### 8. Pair the extension

1. Click the Orchesh toolbar icon. The side panel opens.
2. Click **Open pairing page** (or go to Settings → Extension devices → Pair a device). The page shows an 8-character code, valid for 10 minutes and once only.
3. In the side panel, type a device name and the code, then click **Pair**.

The device now shows in Settings → Extension devices. **Revoke** there drops it at once.

### 9. Add your Anthropic API key

Settings → Anthropic API key. The key is tested before it is saved, then stored encrypted. It is never put in `.env`. Pick the models with `MODEL_SMALL` / `MODEL_LARGE` in `.env` and restart `pnpm dev` after a change.

### 10. Start the portal simulator

```bash
pnpm sim
```

Open **`http://localhost:4000`**, not `127.0.0.1`. The extension allows only the host name `localhost` over plain http. In the side panel, under **Allowed sites**, click **Allow** for `localhost`. The simulator is a synthetic GST REG-01-like flow (A-02, A-47).

| Simulator input | Value |
|---|---|
| Username / password | `sim_user` / `Sim@12345` |
| Captcha | `7XK2QF` |
| OTP / EVC | `123456` |
| Reset all sessions | `http://localhost:4000/sim/reset` |
| Pre-fill a canary client | `http://localhost:4000/sim/prefill?client=canary1` (`canary1` to `canary20`; the app seed has clients 1 to 5) |
| Page drift | `?drift=<names>` on any page, or `SIM_DRIFT=<names>` in `.env` (names in `apps/simulator/src/drift.ts`) |

The simulator listens on `SIM_PORT` from `.env` (default 4000).

### 11. Evals

`pnpm evals` runs the eval runner (`apps/simulator/src/evals/`) over `evals/cases`. By default it is a dry run: it builds each AI request and scans it, with no API call. `EVALS_LIVE=1` calls Claude with the key of the user named in `EVAL_USER_EMAIL` and spends tokens. Flags: `--set <name>`, `--case <id>`, `--dry` (`apps/simulator/src/evals.ts`). It exits non-zero when a set is below its docs/08 gate.

### 12. Real-browser test

`pnpm --filter @orchesh/simulator e2e -- <scenario> [client 1-3]` drives the whole product in Playwright's Chromium with the built extension loaded: sign in, pair in the real side panel, a REG-01 run on the simulator with a scripted human at every gate. Code: `apps/simulator/src/e2e/`.

- Once: `pnpm --filter @orchesh/simulator exec playwright install chromium` (the browser is not downloaded by `pnpm install`, and typecheck / lint / build do not need it).
- Needs `pnpm dev`, `pnpm sim`, a built extension whose ID is `EXTENSION_ORIGIN`, and a test user that owns canary clients and the REG-01 skill: `E2E_EMAIL`, `E2E_PASSWORD`, `E2E_CLIENT` (display name; default `U2 canary client <n>`). Never the demo user.
- Scenarios: `pair`, `suggest`, `suggest-evidence` (toolbar click first, so masked screenshots are saved), `auto` (skill above Suggest), `teach`, `robust`, `raise`, `docs`.
- Output (screenshots, socket frames, summaries) goes to `.data/e2e/` or `E2E_OUT`; one line per step is appended to `docs/e2e-log.txt`. `E2E_HEADLESS=1` hides the browser; `E2E_SERVER_LOG=<file>` adds the server log to the leak scan.
- A full Prepare + check run (`suggest`) takes about 15 minutes: the scripted human does every field and every gate. Use `E2E_HEADLESS=1` when you are working on the desktop, so no browser window opens or takes the keyboard.

### 13. Seed skill tools

| Command | What it does |
|---|---|
| `pnpm --filter @orchesh/simulator run sigs` | Checks the seed skill's page signatures and step targets against the simulator pages. Needs `pnpm sim`. |
| `pnpm --filter @orchesh/simulator run autofill [canary1 ...]` | Walks the seed skill on the simulator for each canary client, with no browser and no AI. Reaching the acknowledgement page proves code filled every required non-gate field. Needs `pnpm sim`. |
| `pnpm --filter @orchesh/db run reseed-skill -- <user email>` | Dev tool. Writes the current seed files (`packages/db/seed/reg01`) as a new **draft** version of that user's REG-01 skill and adds missing synthetic profile fields to their canary clients. The user approves the draft in the app (R8). `--sign-dev` approves it for `e2e-…@example.invalid` test users only. |

## Repo map

| Path | What it is |
|---|---|
| `apps/web` | Next.js app + API routes + WebSocket gateway (`server.ts`), run engine, Settings, Teach, Review |
| `apps/extension` | Chrome/Edge MV3 extension: side panel, value-blind snapshot, executor, gate detector, recorder. IT install guide: `apps/extension/INSTALL.md` |
| `apps/simulator` | Synthetic REG-01-like portal on `localhost:4000` with drift switches |
| `packages/shared` | `enums.ts`, zod schemas, extension ↔ server message contracts, canary data |
| `packages/db` | Drizzle schema, SQL migrations, RLS, run state machine, skills, seed |
| `packages/vault` | `KeyProvider` (local AES-GCM / AWS KMS) and `BlobStore` (local folder / S3) |
| `packages/ai-proxy` | The only path to Claude: key decrypt, caps, PII/canary scan, `ai_usage` rows |
| `packages/resolver` | Step → element resolver: cache, rules, AI |
| `packages/snapshot` | Value-blind page snapshot used by the extension |
| `prompts/` | Runtime system prompts and JSON schemas |
| `evals/` | Eval case files |
| `infra/` | AWS CDK app for ap-south-1 (written, not deployed). Needs `certificateArn`, `appUrl`, `extensionOrigin` in `infra/cdk.json` context |
| `Dockerfile` | App image used by the CDK stack |
| `scripts/gen-enums.ts` | `pnpm gen:enums`: generates enum code from `packages/shared/src/enums.ts` |

Other root scripts: `pnpm typecheck`, `pnpm build`, `pnpm lint`.

## Read next

| File | Why |
|---|---|
| `BUILD_REPORT.md` | What was built, what was not, the risks to test first (written at the end of the build) |
| `DECISIONS_TAKEN.md` | Every major choice made during the build, and how to undo it |
| `SHORTCUTS.md` | Every `// shortcut:` left in the code, with its upgrade path |
| `OWNER_TODO.md` | What only the owner can do (legal, AWS, testing) |
| `apps/extension/CONTRACT.md` | Extension ↔ server contract |
| `docs/` | The plan: product, architecture, privacy, resolver, UI, data model, security |

## Safety notes

- **No real data.** Use only the seeded canary clients and the simulator. No real PAN, Aadhaar or GSTIN, anywhere.
- **`ORCHESH_GOV_AUTOMATION` stays `off`** (A-01, rule R11). With it off, `*.gov.in` and `*.nic.in` sites get only Prepare + check: a field sheet with Copy buttons, no automated typing. Turn it on only after a positive written legal opinion.
- **Do not deploy** (`cdk deploy`) or hand the extension to a firm until the items in `OWNER_TODO.md` are done: legal opinion, AWS account, pen test, DPDP / CERT-In checklist.
- The dev secrets and the demo password are for this laptop only.
