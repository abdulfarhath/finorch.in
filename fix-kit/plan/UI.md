# UI.md — how to build the screens

## 1. Source of the look

| What | File | Rule |
|---|---|---|
| Base stylesheet (approved) | `design/css/hallmark.css` | Port its variables and classes into the app. Same values. |
| Additions for other screens | `design/css/screens.css` | Tables, tabs, key-value, side panel, sign-in |
| Avatars | `design/avatars/avatar.py` + `design/avatars/svg/*.svg` | Port `avatar.py` to a React `<Avatar role who state size>` that outputs the same SVG. Or serve the SVG files. |
| Screens | `design/screens/*.html` + `design/screens/png/*.png` | Build each page to look like its HTML + PNG. Open the HTML in a browser to inspect. |
| Words | `packages/shared/src/terms.ts` | No hard-coded UI words in components |

If the app already uses Tailwind/shadcn: keep the components, but map their tokens to the
Hallmark variables (`--color-paper`, `--color-accent`, …) so the result looks like the PNGs.

## 2. Layout

```
 +-----------+------------------------------------------+-------------------+
 | side nav  | main                                     | right panel       |
 | 248 px    | command deck / page content              | 344 px            |
 |           |                                          | your turn         |
 | brand     |                                          | on mission        |
 | new       |                                          | tokens this month |
 |  session  |                                          |                   |
 | command   |                                          |                   |
 |  deck     |                                          |                   |
 | runs      |                                          |                   |
 | skills    |                                          |                   |
 | files     |                                          |                   |
 | usage     |                                          |                   |
 | settings  |                                          |                   |
 | officers  |                                          |                   |
 |  gst  3   |                                          |                   |
 |  shopping |                                          |                   |
 |  ...      |                                          |                   |
 | user      |                                          |                   |
 +-----------+------------------------------------------+-------------------+
```

| Nav item | Page | Remove from the old build |
|---|---|---|
| command deck | `Main.html` | Queue page, Clients page, Client profile page |
| runs | `Runs.html` | — |
| skills | `Templates.html` area + soldier list | — |
| files | `Files.html` | — |
| usage | `Usage.html` | By-day charts |
| settings | `SettingsKeys.html`, `SettingsRules.html` | Devices tab, limits page with 3 limits, retention page |
| officers (list) | `Officers.html`, `Soldier.html` | Autonomy slider |

## 3. Avatars: when to show which

| Where | Avatar | Size |
|---|---|---|
| Command deck greeting, welcome, sign in | commander | 150 / 180 |
| Commander chat messages | commander | 48 |
| Officer cards | officer-{who}-{state} | 96 |
| Rows (your turn, on mission, runs list, soldier lists) | soldier-{who}-{state} | 48 / 32 |
| Run / soldier page header | soldier | 96 |
| Extension side panel header | soldier | 56 |
| Empty / error states | officer idle / soldier blocked | 64 |

| State | Avatar state | Readout colour |
|---|---|---|
| idle, ready | `idle` | ink-2 |
| running, training, replay | `working` | live (green) |
| your turn, needs you | `waiting` | accent (brass) |
| failed, page changed | `blocked` | error (red) |
| done | `done` | live |

New officers take the next palette in `avatar.py`: gst, shopping, reports, hr, sand, cyan.

## 4. Templates

Build all 17 renderers (`plan/TEMPLATES.md`). Show them in the commander chat as cards
like `Commander.html` and `Train.html`. Buttons send actions to the server; never run AI text.

## 5. Copy rules

| Rule | Example |
|---|---|
| Lowercase for nav, buttons, headings, readouts | "give order", "your turn" |
| Sentence case for row titles | "Enter the OTP for the GST portal" |
| State, comma, reason | "failed, portal timed out" |
| No "please", no "successfully", no exclamation marks | — |
