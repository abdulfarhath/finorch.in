STATUS: READY (code head is the commit before this doc; see `git log -2`)

# lane/srv-harden — server browser hardening (9 Dec 2026)

Base: origin/lane/integ (dd74250). Not deployed; CDK stack still not wired into app.ts. No third-party downloads, no seccomp profiles.

## What changed
1. **Host is no longer root.** `main.ts`: read secret file (root-only) -> bind :4300 -> start egress proxy -> fork the root launcher (`launcher.ts`, `launcher-main.ts`, `launcher-client.ts`; config fixed in its env at fork, IPC = strict zod, only a userId or a download guid) -> `dropPrivileges` (`privs.ts`: setgroups, setgid, setuid, proves setuid(0) fails). Host keeps CapEff 0. `/app` is root-owned in the image.
2. **One uid per user** (`uid-alloc.ts`): range CHROME_UID_BASE.. (default 20000, 10000 uids), map only in launcher memory, rebuilt at start from profile and download dir owners. Profile dir 700 of that uid, Chrome TMPDIR = that dir, fixed args/env/proxy. A dir of another user's uid or the host's uid is refused.
3. **DevTools**: default `--remote-debugging-pipe` relayed by the launcher to a 0600 Unix socket owned by the host uid, so no TCP port exists. `CHROME_DEVTOOLS=port` keeps loopback port mode with the /proc/net/tcp owner check (`devtools-owner.ts`, also checked again by the host in `checkEndpoint`).
4. **Downloads** go through the launcher (host cannot open the user's dir): the dir is emptied by a child running as the user's uid (async, SIGKILL timer); reads use O_NOFOLLOW|O_NONBLOCK + owner/size checks.
5. **Launcher hardening from 5 review rounds**: no root tree walk in a user-controlled dir; legacy handover only after all processes of both uids are killed (STOP-then-KILL sweep, zombie-leader and D-state aware, async, escalates after 20 rounds); top dir chowned last; umask 077; nproc ulimit + pids_limit + init reaper in compose/CDK; EFS access point no longer forces uid 1000 (ClientRootAccess).
6. **Smoke test fixed**: the flake was a real viewer bug (a failed `Page.startScreencast` was never retried; `viewer.ts`), not a missing compositor. Smoke now also runs through the real launcher.
SHORTCUTS 323/324/325 updated, 381-384 added; DECISIONS_LOG row D-srv-harden.

## Proofs (tests that fail without the change)
- viewer retry reverted -> viewer.test fails (before: smoke 0 frames 3/3 runs; after: 17 frames, 6/6 + 2/2 runs).
- Real root tests with real uids and Chrome: `launcher-real` (A and the host uid cannot ls/cat/touch B's profile; no TCP listener of any user uid; users cannot connect to the socket; detached daemon dies on kill; root never deletes or chowns below a user-owned dir; FIFO cannot hang; SIGSTOP of the emptying child cannot freeze the launcher; '_' names keep uid after restart), `main-real` (real main.ts as root ends uid 41990, CapEff 0, no groups, exactly one root child = launcher, umask 077, no launcher outlives host), `smoke` via launcher.
- Mutations caught (examples): one shared uid, no O_NOFOLLOW, no O_NONBLOCK, socket mode 0777, no setgroups, strictObject->object, no chownTree order, root emptier, SIGKILL->SIGTERM, range/host-uid refusal removed, old-owner kill removed, kills after chown, zombie/D handling removed, scan skipping '_', dl-dir owner refusal, umask removed, dl-list cap, no stop-then-kill. Opus reviewers ran ~60 mutations over 5 rounds.
- Review rounds (Opus, adversarial, root sandbox): R1 2 HIGH + 3 MED (root lchown/rmSync races, FIFO hang, '_' uid reuse, vacuous test) -> fixed; R2 1 HIGH (SIGSTOP freezes launcher) + MED tests -> fixed; R3 2 MED (fork bomb vs kill, 3 untested checks) -> fixed; R4 2 MED (zombie leader with threads, D-state vfork) -> fixed; **R5: no HIGH/MED, VERDICT CLEAN** (LOWs fixed: escalation, test sort, non-blocking test).

## Gate counts (final tree)
typecheck 0 errors; eslint clean on changed files; extension build OK. browser-host files alone (pass/fail): deploy-config 2/0, downloads-chrome 4/0, downloads 16/0, egress-proxy 6/0, host 24/0, launcher-real 3/0, launcher 24/0, main-real 1/0, membrane 5/0, server-hands 3/0, smoke 2/0, ssrf 2/0, viewer 6/0. web lib/browser: registry 2, start-run 3, stream 2, takeover 3, viewer-token 4 (all 0 fail). Benches alone: contract 2, whatsapp 5, runs 8 (0 fail). Full `pnpm test` not run.

## Still needs a real container run (nothing here ran in Docker/ECS)
- Image build and `docker compose --profile browser up`: HOST_UID drop under the real entrypoint (pnpm as pid 1 + init), Chrome sandbox ON with SYS_ADMIN + default seccomp for a per-user uid, /run/finorch-cdp creation, root-owned /app readable by node, nproc/pids limits with real Chrome thread counts (Chrome uses hundreds of threads; 2048/8192 untested).
- Fargate: --no-sandbox path, EFS access point without posixUser + ClientRootAccess (SHORTCUTS 383), initProcessEnabled, ulimits.
- Residual by design: the launcher is root with the container's capability set (324); port mode shares loopback (381, default is pipe); uids never released (384); a real fork bomb under nproc was not run (the sandbox would starve).
