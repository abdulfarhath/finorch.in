/**
 * Feature #7 (D-ext1): DATA EXTRACTION TO A FIXED FORMAT. The one contract shared by the page reader (content script,
 * packages/snapshot/src/tables.ts), the server (apps/web/src/lib/extract) and the saved skill step.
 *
 * | part | who sees it |
 * | `PageStructure` | the AI (R3): labels, roles, headers, counts and per-column SHAPES only. Never a cell value. |
 * | `ExtractionMap` | written by the AI (or repaired from labels), saved in the skill step, read by code. |
 * | `ReadResult`    | code only: the cell values. Never in a prompt, a log, an AI table or an audit row (R2). |
 *
 * No word lists: a column's type comes from the AI (from the header and the shape), never from a header word table.
 */
import { z } from "zod";

/** Output column types. Code parses and checks each cell by its column's type (lib/extract/validate.ts). */
export const EXTRACT_COL_TYPES = ["text", "number", "money", "percent", "date", "id"] as const;
export const zExtractColType = z.enum(EXTRACT_COL_TYPES);
export type ExtractColType = z.infer<typeof zExtractColType>;

export const EXTRACT_FORMATS = ["csv", "xlsx"] as const;
export const zExtractFormat = z.enum(EXTRACT_FORMATS);
export type ExtractFormat = z.infer<typeof zExtractFormat>;

/** Source kinds: an HTML / ARIA table or grid, a repeated list of items, or one set of label -> value fields. */
export const EXTRACT_KINDS = ["table", "list", "fields"] as const;
export const zExtractKind = z.enum(EXTRACT_KINDS);
export type ExtractKind = z.infer<typeof zExtractKind>;

/** Limits (code checks them; a page bigger than this is cut and the owner is told). */
export const EXTRACT_LIMITS = {
  sources: 30,
  cols: 60,
  /** Rows read per page. */
  rowsPerPage: 2000,
  /** Rows in one output file (all pages). */
  rowsTotal: 50000,
  pages: 200,
  cell: 2000,
  label: 120,
  controls: 80,
} as const;

/**
 * How long each side waits for one page call (ms). The extension's relay gives a page call `relay` ms; its `read` is
 * retried up to READ_RETRIES times (600 ms apart) right after a next click, so the server waits longer than one
 * attempt plus the retry pauses: it must never give up while the relay still works on the answer.
 */
export const EXTRACT_TIMEOUTS = {
  relay: { scan: 30_000, read: 60_000, next: 45_000 },
  server: { scan: 35_000, read: 75_000, next: 50_000 },
} as const;

/**
 * The relay's retry of a `read` right after a next click (the tab may navigate: no receiver for a moment). Only a FAST
 * failure (no receiver / no page) is retried; a "timeout" reply is never retried. `fastFailMs` is the bound the relay
 * assumes for one fast failure. Worst case of one read: relay.read + tries * (fastFailMs + pauseMs).
 */
export const EXTRACT_READ_RETRY = { tries: 5, pauseMs: 600, fastFailMs: 2_000 } as const;

/**
 * The page could not be reached: no reply, a timeout, or the socket dropped or was replaced. NOT a verdict on the page:
 * the run is retried (resync) and the saved step is never marked as needing repair because of it.
 */
export class PortLost extends Error {
  constructor() {
    super("the page did not answer"); // no page text in the message
    this.name = "PortLost";
  }
}

const zLabel = z.string().max(EXTRACT_LIMITS.label);

/**
 * Shape of one column's cells, counted by the page reader (no value): how many cells, how many are empty, how many
 * look like a number, a date, an id (letters + digits); min / max text length. The AI picks the type from this and
 * the header. Counts only.
 */
export const zColShape = z.strictObject({
  n: z.int().min(0),
  empty: z.int().min(0),
  num: z.int().min(0),
  date: z.int().min(0),
  id: z.int().min(0),
  len: z.tuple([z.int().min(0), z.int().min(0)]),
});
export type ColShape = z.infer<typeof zColShape>;

/**
 * One readable source on the page, value-blind (R3). `headers[i]` is a column header (table / list) or a field label
 * (fields) as page text; a header that looks like a value (looksLikeValue) is replaced by `#<i+1>` (its place).
 */
export const zSourceInfo = z.strictObject({
  /** Place in page order among sources of every kind (0-based); the last fallback of a map. */
  index: z.int().min(0),
  kind: zExtractKind,
  /** Caption / aria-label / the nearest heading before it, when that is static text and not a value. */
  caption: zLabel.optional(),
  /**
   * D-pop7d (live run 7, wiktionary-meaning): a numbered list (`<ol>`). Markup only, no text: two lists with one "#1"
   * column (Wiktionary's Pronunciation bullets and the numbered meanings) differ by it.
   */
  numbered: z.literal(true).optional(),
  /**
   * Live run 11 (ae-search, automationexercise.com): a grid of repeated tiles (product or result cards) read as a list: one
   * row per tile, one column per text place in the tile (`#1`, `#2`, ...). Markup only, no text.
   */
  tiles: z.literal(true).optional(),
  headers: z.array(zLabel).max(EXTRACT_LIMITS.cols),
  rows: z.int().min(0),
  shapes: z.array(zColShape).max(EXTRACT_LIMITS.cols),
});
export type SourceInfo = z.infer<typeof zSourceInfo>;

/** A button / link the page shows (label only): where the AI finds the next-page control. */
export const zControlInfo = z.strictObject({
  role: z.enum(["button", "link"]),
  label: zLabel,
  disabled: z.boolean().optional(),
});
export type ControlInfo = z.infer<typeof zControlInfo>;

export const zPageStructure = z.strictObject({
  url_path: z.string().max(500),
  sources: z.array(zSourceInfo).max(EXTRACT_LIMITS.sources),
  controls: z.array(zControlInfo).max(EXTRACT_LIMITS.controls),
});
export type PageStructure = z.infer<typeof zPageStructure>;

/** Output field name: snake_case, starts with a letter. */
export const zFieldName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

export const zMapColumn = z.strictObject({
  /** The header (table / list) or field label (fields) exactly as in `PageStructure.headers`. */
  header: zLabel.min(1),
  field: zFieldName,
  type: zExtractColType,
});
export type MapColumn = z.infer<typeof zMapColumn>;

export const zExtractionMap = z
  .strictObject({
    v: z.literal(1),
    source: z.strictObject({
      kind: zExtractKind,
      /** The source's headers when the map was made: how code finds the same table again (most of them must match). */
      headers: z.array(zLabel).min(1).max(EXTRACT_LIMITS.cols),
      caption: zLabel.optional(),
      /** Place among sources when the map was made (a fallback only). */
      index: z.int().min(0),
    }),
    columns: z.array(zMapColumn).min(1).max(EXTRACT_LIMITS.cols),
    /** Next-page control by role + label (D-cc2: Next is a click the agent does). Absent = one page. */
    pagination: z
      .strictObject({
        next: z.strictObject({ role: z.enum(["button", "link"]), label: zLabel.min(1) }),
        max_pages: z.int().min(1).max(EXTRACT_LIMITS.pages),
      })
      .optional(),
    format: zExtractFormat,
    /**
     * Live run 4 ("who owes the most"): the goal asks for the ONE row with the highest (`max`) or lowest (`min`) value of a
     * column. `header` is one of `columns[].header`. Code compares the cells (the model never sees one, R2) and shows that
     * row to the owner on the card (`answerOf`). Absent = no such question.
     */
    pick: z.strictObject({
      header: zLabel.min(1),
      want: z.enum(["max", "min", "first"]),
      /**
       * Live run 11 (ae-search, "the names of the first 3 products"): with `first`, how many rows in page order the owner is
       * shown (2 to 8). Absent = one.
       */
      count: z.int().min(2).max(8).optional(),
    }).optional(),
  })
  .superRefine((m, ctx) => {
    const fields = new Set<string>();
    for (const [i, c] of m.columns.entries()) {
      if (fields.has(c.field)) ctx.addIssue({ code: "custom", path: ["columns", i, "field"], message: "field names must differ" });
      fields.add(c.field);
    }
    if (m.pick && !m.columns.some((c) => c.header === m.pick!.header)) ctx.addIssue({ code: "custom", path: ["pick", "header"], message: "pick.header must be one of the columns' headers" });
    if (m.pick?.count !== undefined && m.pick.want !== "first") ctx.addIssue({ code: "custom", path: ["pick", "count"], message: "pick.count only with want = first" });
  });
export type ExtractionMap = z.infer<typeof zExtractionMap>;

/**
 * What the page reader returns for one page (code only, R2): one row per item, cells in `map.columns` order.
 * `missing`: mapped headers not found on the page (the map needs a repair). `next`: the next control's state.
 */
export const zReadResult = z.strictObject({
  ok: z.boolean(),
  /** Why nothing was read (no value): no_source = the mapped source is not on the page. */
  error: z.enum(["no_source", "bad_map", "read_failed"]).optional(),
  missing: z.array(zLabel).max(EXTRACT_LIMITS.cols),
  rows: z.array(z.array(z.string().max(EXTRACT_LIMITS.cell)).max(EXTRACT_LIMITS.cols)).max(EXTRACT_LIMITS.rowsPerPage),
  /** Rows were cut at `rowsPerPage`. */
  cut: z.boolean().optional(),
  next: z.enum(["enabled", "disabled", "absent"]),
  /** fnv64 of this page's rows: the driver stops when a page repeats (a next control that does nothing). */
  page_key: z.string().regex(/^[0-9a-f]{16}$/),
});
export type ReadResult = z.infer<typeof zReadResult>;

/**
 * How the server reaches the page (the extension's content script, or the server browser through the same content
 * script). `next` clicks the map's next control (never a gate control) and resolves after the page settled; false =
 * not clicked (absent, disabled, gated).
 */
export interface ExtractPort {
  scan(): Promise<PageStructure | undefined>;
  read(map: ExtractionMap): Promise<ReadResult>;
  next(map: ExtractionMap): Promise<boolean>;
}

/** Recipe step payload of an extract step (format 4 skills): the saved map. Replay reads with it, no AI call. */
export const zExtractStep = z.strictObject({ map: zExtractionMap });
export type ExtractStep = z.infer<typeof zExtractStep>;
