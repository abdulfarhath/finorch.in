# WHAT_WENT_WRONG.md — why this fix exists

The first build (from `orchesh-build-kit`, plan v2.1) moved away from the owner's plan.
This file lists each mistake so the builder does not repeat it.

| # | Owner's plan | What the first build did | Fix item |
|---|---|---|---|
| W1 | The AI opens the website and **does the task from the user's order**, and records its own steps so next time is easy | "Teach by demonstration": the **user does the whole task by hand**, the extension records the user, one AI call writes steps after | FX5 |
| W2 | Session data is enough | Clients list, client profiles, client fields, per-client consent, tasks table, deadlines | FX1, FX2 |
| W3 | Hallmark look with commander / officer / soldier avatars | Plain dark shadcn look; avatars were coloured tiles; design files never given to the builder | FX3 |
| W4 | Commander chat at the centre of home | Queue / tables as main view | FX2, FX3 |
| W5 | 17 visual answer templates | Cut to 8 cards | FX4 |
| W6 | Simple usage: tokens per session | Charts by day, limit pages | FX8 |
| W7 | Simple product | Extra legal machinery (9 retention classes, hash-chain audit, incidents, terms watch, device list) | FX9 |
| W8 | Trust by review before submit | Autonomy slider (3 levels, unlock counts) | FX7 |

Root causes:

| Cause | Rule now |
|---|---|
| Review ideas were taken as a whole | Only `DECISIONS.md` decides |
| Major choices were not shown to the owner | Every major choice goes into `FIX_DECISIONS_TAKEN.md` with the reason and how to undo it |
| The design was not inside the build kit | `design/` is inside this kit; build the UI from it |
