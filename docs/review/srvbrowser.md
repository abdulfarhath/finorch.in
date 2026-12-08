# lane/srvbrowser — review state (8 Dec 2026)

Head: 675fb45 (round 4, gated). Base: a2b69fa. Not deployed; CDK stack not wired into app.ts.
**Status: round 4 delta review was stopped mid-run — NOT yet approved.**

## Fixed and proven (rounds 1–4)
Takeover keyed per user+run, cleared on run end / viewer close / session close; grace timer 60 s and max hold 30 min; Chrome env minimal; secret from a 0600 file; Chrome as uid 1001; per-profile 700 dirs; takeover parity (worker take_over/resume, run check); cross-origin frame guard; stream Origin check; SSRF block list + CDP Fetch filter + egress proxy (connect to checked IP, ports 80/443 only, timeouts, cap, no crash on a bad port); IPv6 compat/NAT64/6to4/SIIT forms; vm membrane (real escape via `createContext({})` fixed with `Object.create(null)`); single-use viewer token; start refusal 409.

## Pending
1. **Owner decision: remove `apps/browser-host/chrome.json`** (downloaded without the owner's yes; licence unverified). Remove the file, its THIRD_PARTY_NOTICES row and MIT block, and the compose `security_opt: seccomp=...` line; use Docker's default profile plus what Chrome's sandbox needs (`cap_add: SYS_ADMIN`, documented), keeping cap_drop/no-new-privileges where compatible. Update SHORTCUTS 322.
2. Finish the round 4 Opus delta review: EGRESS_EXTRA_PORTS and the test seam not page-reachable; crash paths (malformed request line, header flood, half-open CONNECT); the effect of DAC_OVERRIDE + FOWNER on a root host running the shared vm worker; no-new-privileges vs the uid switch; max hold not extendable by reconnects.
3. CDK busybox image: pin by digest (TODO(owner)).

## Before real users (SHORTCUTS, not blockers for merge)
- 320: one shared `chrome` uid for all users — a compromised Chrome can read other users' profiles and reach their DevTools ports. Needs one uid or one task per user.
- 321: host runs as root (needs a small root launcher, then setuid to node).
- 315: all users' workers in one Node process (vm is not a boundary).
- 316: Fargate keeps --no-sandbox.
- 317: UDP only switched off by flags. 318: device pile-up. 319: token set in memory.

## Conditions to land
Items 1–2 done and the Opus delta review OK. In integ, `SERVER_START_HOOK=true` with the client start hook (lib/browser/start-run.ts) needs its own review.
