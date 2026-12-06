A readout is a short mono line for a state, number, date or code; color shows the state.

## States
| State | Class | Color token | Example |
|---|---|---|---|
| Neutral | `readout` | `ink-2` | "not begun", "oct 2026", "run 205" |
| Running, filed, done | `readout live` | `live` | "running, step 4 of 9", "filed" |
| Needs you, late | `readout wait` | `accent` | "needs you, otp", "20 nov, late 1 d" |
| Failed, blocked | `readout err` | `error` | "failed, portal timed out" |

## Rules
- Always write the state in words. Color is a second signal, never the only one.
- Give the reason after a comma: "needs you, otp"; "failed, portal timed out".
- Lowercase. No dots, pills or icons in front.
- Dates: day and short month ("20 nov"), then days left or late.
- Do not use these four colors for decoration.

You provide the text and the state class.
