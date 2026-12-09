STATUS: READY (code head = the commit before this file's own commit; see `git log lane/followups-lows`)

# lane/followups-lows (9 Dec 2026)

Base: origin/lane/integ. Four open LOWs fixed, each test red before its fix. Opus review (skeptical, mutation proofs): no HIGH; one MED (wiring untested) and LOW-1 handled below.

## Fixed (test first, then fix)
| Item | Fix | Proof (fix reverted, test red) |
|---|---|---|
| integ LOW 5: three SSRF guards drift | One range table `lib/net/ssrf.ts isBlockedIp` (`readMapped`, `refuseNat64` options); `workflows/ssrf.ts` and `connections/mcp.ts` delegate. The MCP guard let `2002:7f00:1::`, site-local, documentation and multicast IPv6 through; `100::/64` was open in net. | `net/ssrf-one-table.test.ts` 3 red; `mcp.test.ts` D-rev14 red. `mcp.test.ts` edited on purpose: `fec0::1` moved from allowed to refused, 3 refused addresses added (stricter; nothing removed). |
| integ LOW 4: declined gate matched by time | `declineSubmit` returns the open SUBMIT gate id; the audit row carries it; `ownerFinalLearned` drops that gate by id (old rows: time window). | `gov.test.ts` "a decline that names its gate" red; `declineOf` unit test. |
| listloop L8: replaced sheet blocks result CSV | `resultCsv` falls back to Row, Status, Note (no sheet cell). | bench `result-csv-after-the-sheet-is-replaced` red. |
| integ LOW 5 (part): merge ignores workflows | `mergeSkills` refuses while a non-archived workflow's newest version names the dropped skill. | bench `merge-refused-while-a-workflow-names-the-dropped-skill` red. |

Decision row: D-followups-lows.

## Review notes left open (LOW)
- The audit-row wiring (`actions.ts` passes the gate id) has no end-to-end test (pure parts tested).
- Merge check ignores a workflow run already in progress on an older version; "newest version only" has no bench row.
- The owner is told only "I could not merge these skills" (terms.ts) not to repoint the workflow first.

## Skipped (and why)
- integ 1, 7 (`owes_submit` flag / learning saves the owner's gov Submit), 2: change what every learned skill holds; owner/learn-lane decision.
- integ 3 (resume after commit): refactor of a working path, no failing behaviour.
- integ 5 rest (loop list pause by id; sheet file names to the route model), 6 (CSV formula guard on extract CSV: cells kept exact on purpose, owner decision).
- free.md misses ("Send 500 rupees", "500/-", non-English): need a word list (owner rule forbids). Gov hosts outside .gov.in/.nic.in: R12 scope decision. Bare Subscribe/Upgrade gate: round-3 design.
- quality 4, 5 (background-image masking size rule): safety-sensitive masking, needs a real browser and an owner decision. quality 3, 7: paid model calls.
- learn/find/rules/pwmgr items needing live runs, real Bitwarden/1Password docs, a real Postgres (rules 4), a real site; pwmgr shared-host parent domain needs a public-suffix list.
- downloads: picker on the hand-done-upload card (`runNeedsSlot` already accepts `tr.manual`; the slot is cleared on the next snapshot; needs a live run to pick the right fix); replay re-click, sub-frame downloads (live).
- extract 6b, listloop LOW-3/LOW-4/L1/L5/L6, api 3-7, fix-relearn2 LOW 3/6 (no drivable test): not done.

## Gate
- `pnpm typecheck`: apps/web clean except `@finorch/sdk` (missing module, pre-existing, also fails `api.bench.ts`); apps/browser-host cannot run (node_modules missing in this container).
- eslint on all changed files: clean. `node apps/extension/build.mjs`: ok.
- Bench files alone: listloop 11/11, find 35/35, free-mode 30/30, controller 24/24 (workflow-blocks, workflow-resume, pwmgr: see final report).
- Unit alone: ssrf-one-table, net/ssrf, workflows/ssrf, workflows/http, connections/mcp, pwmgr/*: 56/56; gov.test 9/9.
