# Landing lane/integ into main (9 Dec 2026, scheduled cloud run)

STATUS: READY, NOT MERGED. Review and gate are clean; the only block is that this cloud session's permission settings
refused `git push origin main`. main (origin) is untouched at 1241d5e5.

## What was done

- origin/main (1241d5e5) is an ancestor of lane/integ: a fast-forward merge is possible.
- Review of e6bfd44c..dd742501 (fix-ordervals, fix-ext2, fix-relearn2) and of every landing fix: 3 rounds (5-7 in
  docs/review/integ.md), final **0 HIGH / 0 MED / 3 LOW**. Fixes: 19505cde, e9a0c6ae, 04a6467c (D-land-away), 12bc2ed2,
  each with a test that fails without it.
- Gate on 12bc2ed2: typecheck, eslint (486 changed files), extension build, fresh migrate (37), 52 bench files alone
  (596 pass, 0 fail), 307 unit files alone (2129 pass, 0 fail). Docs commit on top: 6bb82562 / this file.

## What is needed

The owner (or a session allowed to push main), from a clean checkout:

```
git fetch origin
git checkout main && git merge --ff-only origin/main
git merge --ff-only origin/lane/integ      # if ff is impossible: git merge --no-ff origin/lane/integ
git push origin main
```

Or allow `git push origin main` for the scheduled task and let it run again.
