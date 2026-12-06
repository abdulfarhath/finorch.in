# Layout patterns

These are patterns. The project plan decides which screens use them and what they contain.

## 1. Work screen

```
┌──────────┬───────────────────────────────────────────┬────────────────┐
│ sidebar  │ order line                                │ activity       │
│ 216 px   │ counts strip                              │ column         │
│          │ section head            [one tool]        │ 328 px         │
│ nav      │ ┌───────────────────────────────────────┐ │                │
│ items    │ │ data table                            │ │ row lists      │
│          │ └───────────────────────────────────────┘ │                │
│ user     │ section head                    [link]    │                │
│          │ ┌───────────────────────────────────────┐ │                │
│          │ │ data table                            │ │                │
└──────────┴─┴───────────────────────────────────────┴─┴────────────────┘
```

- Three columns with 1 px `rule` lines between them. Class `shell` on the grid.
- Main column: padding `space-lg`; sections `space-lg` apart.
- The first thing in the main column is what the user acts on. No greeting, no hero, no large title. The page title is present for screen readers only.
- Below 80rem the activity column moves under the main column. Below 60rem the sidebar becomes a top block and its items wrap.

## 2. Section

A section is a head row and one box.

- Head row: the title at the left in `display-s`, lowercase. At the right, one item only: a count readout, a small tool button, or a link.
- Then one box: a table (`tablebox`), a row list (`rows`) or a counts strip.
- Gap between head and box: `space-sm`.

## 3. Activity column

Stacked sections of short row lists. Order them by urgency for the user:

1. What needs the person (stops for OTP, captcha, review, signature, payment).
2. What runs now.
3. Proof of what ended.

Each list has three to five rows and a link to the full list.

## 4. The stop (human in the loop)

When an agent needs the person, show it in three places at the same time:

- A row in the needs-you list, with a title that says the act and one button.
- The state cell of that task's table row: `readout wait`, "needs you, otp".
- The count in the counts strip.

Use `accent` for all three. When the person has acted, all three change in the same moment.

## 5. Proof

Each run that ended carries a proof link: the ARN or acknowledgement number, the saved file
with its size or row count, or the step log for a failed run. Show the identifier itself as
the link text, in readout style.

## 6. States of a list or table

| State | Show |
|---|---|
| Loading | The box with its head row and three rows of `paper-3` bars at row height. No spinner. |
| Empty | One line of `muted` text in the box that says what will appear here, and one button for the first action. |
| Error | One line in `error` that says what failed, and a "retry" button. Keep the last good data visible if there is any. |
| Partial | Show the rows that loaded, and a line below: "12 of 40 shown, the rest did not load", with "retry". |

## 7. Density

- 36 px rows, 14 px text, `space-md` cell padding.
- Do not put a card inside a card.
- Do not split one table into many cards.
- Prefer one more column to one more click.

## Do not

- A hero with a greeting and an illustration at the top of a work screen.
- A grid of large cards with an icon above a title.
- Chips or pills with a colored dot for status. Use a readout.
- More than one filled button in a view.
- Dotted or dashed lines.
- Rank or military words, mascots or avatars in the work area.
