The order line is one text input with a send button, where the user types a task for the orchestrator.

## Parts
- A label above the field ("your order").
- One text input, 44 px tall, on `paper-2` with a `muted` border.
- The primary button "send" at the right.
- Option buttons below (for example agent and client), as small secondary buttons.

## Rules
- It sits at the top of the main column. No greeting or hero text above it.
- The placeholder is a real example of a valid order.
- An empty send shows an error line under the field in `error`, and keeps focus in the field.
- The plan decides which options stand below the field.

You provide the placeholder, the options and the submit handler.
