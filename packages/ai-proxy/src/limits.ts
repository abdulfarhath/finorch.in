/** D-provider1 (output budget floor for providers other than Anthropic).
 * Reasoning models count their thinking in the output budget; FINORCH's small budgets (e.g. 400 for a check) would end
 * many of them before the tool call. Other providers get at least this many output tokens. Cost is no limit (owner, 8 Dec).
 */
export const MIN_OUTPUT_TOKENS = 8_000;
