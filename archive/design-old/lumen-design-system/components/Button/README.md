A button starts one action; only one filled brass button stands in a view.

## Types
| Type | Class | Use |
|---|---|---|
| Primary | `btn btn--primary` | The one main action of the view (send an order, approve). Brass fill, `accent-ink` text. |
| Secondary | `btn btn--secondary` | All other actions. Transparent, 1 px `rule-2` outline. |
| Small | add `btn--sm` | Actions inside table cells and list rows. 32 px tall, with a larger hit area. |

## Rules
- One primary button per view. A second strong action is a secondary button.
- Labels are lowercase, verb first, one to three words: "send", "open", "export to excel".
- A row action names what it does to that row: open, view, run, retry, review, sign.
- Use `<button>` for an action and `<a class="btn">` for navigation.
- States: hover, active, focus-visible (2 px `focus` ring) and disabled (55% opacity) are in `bundle.css`.

You provide the label and the handler.
