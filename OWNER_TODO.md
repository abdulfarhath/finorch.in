# OWNER_TODO.md — only the owner can do these

The build does not wait for any of them.

## Before you start the build

| # | Action |
|---|---|
| 1 | Install git, Node 22+, pnpm, Docker, and the Claude Code CLI. |
| 2 | Open Claude Code in this folder and ask it to continue the build (`BUILD.md`). |

## After the build

| # | Action | Where to look |
|---|---|---|
| 1 | Read `BUILD_REPORT.md`, then `DECISIONS_TAKEN.md`, then `SHORTCUTS.md` | Repo root |
| 2 | Run it: `docker compose up -d`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, load `apps/extension/dist` as an unpacked extension, `pnpm sim` | `README.md` (written by the build) |
| 3 | Add your Anthropic API key in Settings; set `MODEL_SMALL` / `MODEL_LARGE` in `.env` | A-08 |
| 4 | Test in this order: privacy (no value reaches the AI) → gates → fill on the simulator → teach → review screen → resolver drift | `docs/08` §5 |
| 5 | Run `pnpm evals` and fix what fails | `evals/` |
| 6 | Replace simulator pages with real saved page copies from a manual REG-01 walk-through | A-02 |

## After testing round 3 (2026-11-21)

Round 3 changed the run engine, the extension and the seed skill. See `BUILD_REPORT.md`, section "After the build".

| # | Action | Why |
|---|---|---|
| 1 | If you run your own `pnpm dev` and `pnpm sim`, stop them and start them again | The engine and the simulator pages changed. A running server keeps the old code. |
| 2 | Open `chrome://extensions` and press the reload button on the Orchesh card | The extension was rebuilt (`apps/extension/dist`). |
| 3 | Get the new seed skill version for the demo user: run `pnpm --filter @orchesh/db run reseed-skill -- demo@example.invalid`, then open the skill in the app, read the diff and approve it | The command only writes a draft. Approval is yours (R8). Without it the demo user keeps the old skill version. |
| 4 | Rotate your Anthropic API key (make a new one, delete the old one, save the new one in Settings) | The old key once reached a server log (A-60). |
| 5 | Answer the three open decisions below | They change behaviour. They were not decided for you. |

Open decisions (from `docs/HANDOFF.md`):

| # | Decision | Today |
|---|---|---|
| 1 | Account deletion: should chats, messages and deadlines be kept for 2 years like other run logs? Is a separate sign-in log needed for CERT-In? | They are deleted at once. Sessions are deleted too, and there is no separate sign-in log (A-66). |
| 2 | Screenshots: should a run pause until you allow screenshots? | The run goes on. It asks you in the side panel and records each missed screenshot (A-59, SHORTCUTS 29). |
| 3 | Keyword router: add 20 more test cases? | 18 of 30 chat cases are answered without the AI. That is exactly the 60 % pass mark, with no margin (A-69, SHORTCUTS 111). |

## Outside the code

| # | Action | Why |
|---|---|---|
| 1 | Send the lawyer request (`docs/11` §5) and ask 3 GSPs about a REG-01 API | R11. Keep `ORCHESH_GOV_AUTOMATION=off` until a positive written opinion. |
| 2 | Ask 3 CA firms if they can install a browser extension | Risk K2 |
| 3 | Design the avatar set | A-07 |
| 4 | AWS account in ap-south-1, then `cdk deploy`; set `KEY_PROVIDER=kms`, `BLOB_STORE=s3` | A-04 |
| 5 | Pen test (incl. the extension), DPDP + CERT-In checklist, name the CERT-In contact | `docs/11` |
| 6 | Confirm retention periods with a CA / lawyer | `docs/11` §6 |
| 7 | Pick the monthly task for the second sub-agent | Q-102 |
