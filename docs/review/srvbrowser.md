# lane/srvbrowser — review state (8 Dec 2026)

Head: 675fb45 (round 4, gated). Base: a2b69fa. Not deployed; CDK stack not wired into app.ts.
**Status: round 4 delta review was stopped mid-run — NOT yet approved.**

## Fixed and proven (rounds 1–4)
Takeover keyed per user+run, cleared on run end / viewer close / session close; grace timer 60 s and max hold 30 min; Chrome env minimal; secret from a 0600 file; Chrome as uid 1001; per-profile 700 dirs; takeover parity (worker take_over/resume, run check); cross-origin frame guard; stream Origin check; SSRF block list + CDP Fetch filter + egress proxy (connect to checked IP, ports 80/443 only, timeouts, cap, no crash on a bad port); IPv6 compat/NAT64/6to4/SIIT forms; vm membrane (real escape via `createContext({})` fixed with `Object.create(null)`); single-use viewer token; start refusal 409.

## Pending
1. DONE (round 5): chrome.json removed (file, notice row + MIT block, compose seccomp line); compose = default seccomp + `cap_add: SYS_ADMIN`, cap_drop ALL, no-new-privileges kept (uid switch in spawn before exec is compatible; documented). SHORTCUTS 322 updated. Test `deploy-config.test.ts`.
2. DONE (round 5, needs the Opus delta review): EGRESS_EXTRA_PORTS read once at start, not page/worker/Chrome reachable (test); proxy crash paths (malformed line, header flood, half-open CONNECT, hanging DNS) with tests; FOWNER dropped (chmod before chown), DAC_OVERRIDE kept and explained; max hold not renewable by reconnect or a repeated take-over (test).
3. OPEN, TODO(owner): CDK busybox image digest. It could not be determined offline.
4. Not run: the compose container with SYS_ADMIN + default seccomp (no Docker here). Note: `host.test.ts` "chrome launch: Chrome is spawned under another uid" fails when the tests run as uid 0 (root sandbox) because `chromeIds({CHROME_UID:"0"})` hits the "above 0" error before "differ"; it is a test-environment artifact, not changed by this round.

5. DONE (round 5 fixes, Opus delta review findings): H1 relaunch without CAP_FOWNER (skip when 700 and chrome-owned, else chown 0 / chmod / chown chrome); M1 half-open peers cannot hold proxy slots (refuse() = end + destroy, fallback timer, client timeout 3x connectMs); M2 compose comment and SHORTCUTS 322 corrected, SYS_ADMIN drop from the host NOT done (unverifiable without Docker; documented); L1 host test uses fixed uids; L2 membrane probe fetch rejection handled; L3 header option pinned by test (431); L6 cap-hit logged once; L8 infra comment fixed.

## Before real users (SHORTCUTS, not blockers for merge)
- 320: one shared `chrome` uid for all users — a compromised Chrome can read other users' profiles and reach their DevTools ports. Needs one uid or one task per user.
- 321: host runs as root (needs a small root launcher, then setuid to node).
- 315: all users' workers in one Node process (vm is not a boundary).
- 316: Fargate keeps --no-sandbox.
- 317: UDP only switched off by flags. 318: device pile-up. 319: token set in memory.

## Conditions to land
Items 1–2 done and the Opus delta review OK. In integ, `SERVER_START_HOOK=true` with the client start hook (lib/browser/start-run.ts) needs its own review.
