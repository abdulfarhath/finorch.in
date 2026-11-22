# NOTE
This is the owner's Lumen design system, copied for reference. Where it conflicts with Hallmark (avatars, rank words, button radius), follow design/DESIGN.md: Hallmark wins.

# Orchesh

Orchesh is an AI agent platform for CA and finance firms. Agents do filings, exports and
portal work in a browser. A person approves each important step.

This design system gives the **look and the patterns** of the Orchesh app. The style is
Hallmark's Lumen theme, set up for dense finance work.

## What this system decides, and what it does not

| It decides | It does not decide |
|---|---|
| Colors, type, spacing, corners, borders, motion | Which pages and sections exist |
| How a button, table, row, readout and nav item look | Which nav items, columns and counts appear |
| Layout patterns (work screen, activity column) | The data, the client names, the copy of each screen |
| Voice rules for labels and states | The product plan |

Take content from the project plan. Take the look from here. The sample text in the
component previews (clients, ARNs, dates) is example data only.

## Who uses the app

Chartered accountants and their staff. They want numbers, due dates, clear status, proof of
what was done, and control before anything is submitted. They work all day in dense tools.
The app must look exact, calm and trustworthy.

## Principles

1. **Data first.** The main object of a work screen is a table or a list. No hero, no greeting.
2. **Status in words.** Every state is written ("needs you, otp"). Color is a second signal.
3. **Proof is visible.** Each finished run links to its ARN, file or step log.
4. **The person signs.** The agent stops before submit, payment and signature. The stop is shown as a row with one action.
5. **One accent.** Brass (`accent`) marks the one main action and the needs-you state. Nothing else is brass.
6. **Calm.** No decorative motion, no 3D, no illustrations and no mascots on work screens.

## Visual foundations

### Color

One theme: night. Tokens are in `tokens.json`.

| Role | Token | Use |
|---|---|---|
| Ground | `paper` | Page |
| Surfaces | `paper-2`, `paper-3` | Boxes; hover and selected |
| Text | `ink`, `ink-2`, `muted` | Main, secondary, labels |
| Lines | `rule`, `rule-2` | 1 px borders and dividers |
| Accent | `accent` on `accent-ink` | The primary button; needs you; late; focus |
| Status | `live`, `accent`, `error` | Running or filed; needs you; failed |
| Agent identity | `agent-teal` … `agent-cyan` | A 10 px mark beside an agent name |

Rules:
- Status colors mean status only. Do not use them to decorate.
- Agent colors mean identity only. They are soft so that they do not look like a status.
- Depth comes from `paper`, `paper-2`, `paper-3` and hairlines. No shadows, no gradients, no glow.
- All text tokens pass 4.5:1 on `paper`, `paper-2` and `paper-3`.

### Type

| Family | Token | Use |
|---|---|---|
| Instrument Serif | `--font-display` | Section heads and large figures. Lowercase. Weight 400 only. |
| Geist | `--font-body` | All other text. 400 and 500. |
| Geist Mono | `--font-mono` | Readouts: numbers, dates, codes, run ids, states. Lowercase. |

All three are Google Fonts. Default app text is 14 px (`body-s`). Section heads are `display-s`.
Use tabular figures everywhere. Do not use bold serif, italic serif or all caps.

### Space, size, corners, lines

- Spacing: `space-3xs` (2) to `space-2xl` (64). Sections are `space-lg` apart.
- Rows are 36 px (`row`). The order input and primary button are 44 px (`control`). Row buttons are 32 px (`control-sm`).
- Corners: `radius-card` (10 px) for boxes, inputs, buttons and nav items. `radius-pill` is for the landing page only.
- All lines are 1 px, solid. **No dotted or dashed lines anywhere.**

### Motion

`dur-micro` (120 ms) for hover and press. `dur-short` (220 ms) for a state change. One easing,
`ease-out`. Change color, background or border only. Nothing loops. With reduced motion,
changes happen at once.

### Icons and images

The app uses almost no icons. Where one is necessary, use a line icon (Lucide, 1.5 px stroke,
18 px) in `ink-2`. No emoji. No illustrations on work screens.

## Content rules

- Lowercase for nav, buttons, section heads, column heads and readouts. Sentence case for row titles and body text. Names of clients and forms keep their own case ("ABC Traders", "GSTR-3B").
- Buttons: verb first, one to three words. "send", "open", "export to excel".
- States: the state, a comma, the reason. "failed, portal timed out".
- Row titles in the needs-you list say what the person must do. "Enter the OTP for the GST portal".
- Dates: "20 nov", then days left or late: "20 nov, late 1 d"; "11 dec, 20 d".
- Give the exact identifier as proof: "arn aa361126004512k", "run 205".
- Plain words: orchestrator, agent, run, client, skill. Do not use rank or military words in the app.
- No exclamation marks, no "successfully", no "please".

## Using the files

- `tokens.json` holds every token. The page also serves a compiled `tokens.css` with the same names as CSS variables (`--paper`, `--accent`, `--space-md`, `--font-display`…).
- `components/bundle.css` holds the component styles. Load it after `tokens.css` and wrap the app in an element with class `app`.
- Each folder in `components/` has a `README.md` with rules and a `preview.html` with the markup.
- There is no JavaScript bundle. The components are HTML and CSS patterns. Build them as React components in the app with the same class names or the same token values.
- Load the three fonts from Google Fonts.

## More sections

- `patterns.md`: layout patterns for work screens.
- `three-d.md`: where 3D and animation (ThreeUI) are allowed.
