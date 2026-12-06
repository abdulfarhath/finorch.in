A progress row shows one running task with a thin bar and a step count.

## Rules
- Title, then a 4 px bar, then a readout with the step count and who acts ("step 4 of 9, gst agent").
- The bar fill is `live` while the agent works and `accent` (class `wait`) while the run waits for the user.
- Always give the step count in text. The bar alone is not enough.
- The bar is solid. No stripes, no dashes, no animation loop.
- Set `role="progressbar"` with `aria-valuenow`, `aria-valuemin`, `aria-valuemax` and a label.

You provide the title, the percent and the step text.
