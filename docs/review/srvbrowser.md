STATUS: READY c4e50ed
# lane/srvbrowser — review state (8 Dec 2026)

Code head: c4e50ed (round 5, gated, Opus review OK). Base: a2b69fa. Not deployed; CDK stack not wired into app.ts.

## History (round 5, cloud agent, 8 Dec 2026)
- 62c8b67: chrome.json removed (owner decision); EGRESS_EXTRA_PORTS read once; proxy header cap, timeouts, DNS-hang refusal; FOWNER dropped; non-renewable takeover hold (real bug: a repeated take-over restarted the 30 min clock).
- Opus delta review of 675fb45 + 62c8b67: NEEDS-FIX — H1 relaunch EPERM without FOWNER; M1 half-open peers hold proxy slots; M2 SYS_ADMIN comment wrong; LOW test bugs (uid test as root, membrane unhandled fetch rejection, weak header test).
- 857b0ba: all fixed (see item 5).
- Opus re-review of 857b0ba: OK, no HIGH/MED. LOWs 3–5 fixed in c4e50ed (no upstream socket when the client left during DNS; 431 asserted strictly; test title).

## Gate at 857b0ba/c4e50ed
typecheck green; eslint clean on changed files; extension build OK; all 28 bench files alone fail 0; browser-host files alone: deploy-config 1, egress-proxy 6, host 24, membrane 5, server-hands 3, ssrf 2, viewer 5 — all pass. smoke.test.ts (1) is FLAKY (`frames arrived: 0`, ~half the runs) at both 62c8b67 and 857b0ba: pre-existing, not a regression; open item.

## Fail-without-fix proofs
Header cap 10 MB → crash-paths test fails; timeouts 0 / DNS race removed → test hangs (killed); renewable hold → hold test fails; old chown/chmod order → host tests 22, 23 fail; old egress-proxy.ts → half-open-peers and maxHeaderBytes tests fail; constant maxHeaderSize → 431 test fails; chrome.json present → deploy-config fails.

## Decisions
D-srv-fix5, D-srv-fix6 in docs/log/DECISIONS_LOG.md (decided by cloud agent, 8 Dec 2026).

## Fixed and proven (rounds 1–4)
Takeover keyed per user+run, cleared on run end / viewer close / session close; grace timer 60 s and max hold 30 min; Chrome env minimal; secret from a 0600 file; Chrome as uid 1001; per-profile 700 dirs; takeover parity (worker take_over/resume, run check); cross-origin frame guard; stream Origin check; SSRF block list + CDP Fetch filter + egress proxy (connect to checked IP, ports 80/443 only, timeouts, cap, no crash on a bad port); IPv6 compat/NAT64/6to4/SIIT forms; vm membrane (real escape via `createContext({})` fixed with `Object.create(null)`); single-use viewer token; start refusal 409.

## Pending
1. DONE (round 5): chrome.json removed (file, notice row + MIT block, compose seccomp line); compose = default seccomp + `cap_add: SYS_ADMIN`, cap_drop ALL, no-new-privileges kept (uid switch in spawn before exec is compatible; documented). SHORTCUTS 322 updated. Test `deploy-config.test.ts`.
2. DONE (round 5, needs the Opus delta review): EGRESS_EXTRA_PORTS read once at start, not page/worker/Chrome reachable (test); proxy crash paths (malformed line, header flood, half-open CONNECT, hanging DNS) with tests; FOWNER dropped (chmod before chown), DAC_OVERRIDE kept and explained; max hold not renewable by reconnect or a repeated take-over (test).
3. OPEN, TODO(owner): CDK busybox image digest. It could not be determined offline.
4. Not run: the compose container with SYS_ADMIN + default seccomp (no Docker here). (The uid-0 host test failure is fixed by L1.)

5. DONE (round 5 fixes, Opus delta review findings): H1 relaunch without CAP_FOWNER (skip when 700 and chrome-owned, else chown 0 / chmod / chown chrome); M1 half-open peers cannot hold proxy slots (refuse() = end + destroy, fallback timer, client timeout 3x connectMs); M2 compose comment and SHORTCUTS 322 corrected, SYS_ADMIN drop from the host NOT done (unverifiable without Docker; documented); L1 host test uses fixed uids; L2 membrane probe fetch rejection handled; L3 header option pinned by test (431); L6 cap-hit logged once; L8 infra comment fixed.

6. OPEN (LOW, pre-existing): ECS EFS access point forces uid 1000, so chown to 0/1001 fails there and the first launch on ECS would throw; CHROME_UID 1001 also mismatches. Fix before any ECS use: drop posixUser (root dir 711) or CHROME_UID=1000 and skip chown.
7. OPEN (LOW, pre-existing): DevToolsActivePort read as root follows symlinks; open with O_NOFOLLOW + fstat owner check (mostly covered by SHORTCUTS 320).
8. OPEN (LOW): profile dir check could use lstat and refuse non-directories; requestTimeout 30 s cuts slow plain-HTTP uploads; smoke.test.ts flaky.
9. NOT PUSHED by this run: `git push` was denied to the build subagents by the permission system; the orchestrator did not push on their behalf. Commits 62c8b67, 857b0ba, c4e50ed and this doc are local in the lane worktree until pushed.

## Before real users (SHORTCUTS, not blockers for merge)
- 320: one shared `chrome` uid for all users — a compromised Chrome can read other users' profiles and reach their DevTools ports. Needs one uid or one task per user.
- 321: host runs as root (needs a small root launcher, then setuid to node).
- 315: all users' workers in one Node process (vm is not a boundary).
- 316: Fargate keeps --no-sandbox.
- 317: UDP only switched off by flags. 318: device pile-up. 319: token set in memory.

## Conditions to land
Items 1–2 done and the Opus delta review OK (met at c4e50ed). In integ, `SERVER_START_HOOK=true` with the client start hook (lib/browser/start-run.ts) needs its own review.
