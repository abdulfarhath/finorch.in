# OWNER_TODO.md — only the owner can do these

The build does not wait for any of them.

## Before you start the build

| # | Action |
|---|---|
| 1 | Use a throwaway machine, VM or container. The loop runs with permission prompts OFF. |
| 2 | Install git, Node 22+, pnpm, Docker, and the Claude Code CLI. Log in to Claude Code. |
| 3 | Run `./build.sh`. Stop it any time with `touch .build-stop`. |

## After the build

| # | Action | Where to look |
|---|---|---|
| 1 | Read `BUILD_REPORT.md`, then `DECISIONS_TAKEN.md`, then `SHORTCUTS.md` | Repo root |
| 2 | Run it: `docker compose up -d`, `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev`, load `apps/extension/dist` as an unpacked extension, `pnpm sim` | `README.md` (written by the build) |
| 3 | Add your Anthropic API key in Settings; set `MODEL_SMALL` / `MODEL_LARGE` in `.env` | A-08 |
| 4 | Test in this order: privacy (no value reaches the AI) → gates → fill on the simulator → teach → review screen → resolver drift | `docs/08` §5 |
| 5 | Run `pnpm evals` and fix what fails | `evals/` |
| 6 | Replace simulator pages with real saved page copies from a manual REG-01 walk-through | A-02 |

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
