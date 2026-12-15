// Feature #7 (D-ext8): the explorer goal line of an extract / download order. No imports: tests load it alone.
/**
 * Feature #7 (D-ext8): the EXTRACT rule rides on the goal of a run whose order the route model read as `extract` or `download` (an AI
 * reading of the order, no word list), not in the explorer's system prompt: every other run's prompt stays as short as
 * before (core3-b2 cost rows).
 */
export const withExtract = (goal: string, orderAction: string | undefined) =>
  orderAction === "download"
    ? `${goal}\n\nIf the site gives the asked file itself (its own download or export button), use that. Only to copy data the page shows that the site gives no file for: use op \`EXTRACT\` on that page (code reads the data and writes the file; you never see it), then \`DONE\`.`
    : orderAction === "extract"
    ? `${goal}\n\nTo get data the page shows (a table, list or fields) into a file, or to tell the user a fact the page shows (a count, a number, a name, which row of a table has the highest or lowest value, or what an article or reference page says first: its opening sentence or summary), use op \`EXTRACT\` on the page that shows it (code reads the data, writes the file and shows a single fact or that one row to the user; you never see it), then \`DONE\`.`
    : goal;
