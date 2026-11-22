The data table is the main object of a work screen: one row per client task or run, with a state and one action.

## Rules
- Rows are 36 px. Text is 14 px. Hairline dividers between rows; no zebra stripes.
- The first cell that names the row is a `<th scope="row">` in medium weight. It stays in view when the table scrolls sideways.
- Numbers, dates, periods, states and codes use the `readout` style. Numbers and dates align right (`class="num"`).
- The state cell uses a Readout with its state class.
- The last column holds one small button per row. Its header is visually hidden.
- Column heads are lowercase, in `muted`.
- Proof (ARN, file, step log) is a link in readout style.
- Put the table in `.tablebox`. On a narrow screen the box scrolls; the page does not.
- A section head above the table carries the title at the left and one tool at the right (for example "export to excel").

You provide the columns and rows. The plan decides which columns exist.
