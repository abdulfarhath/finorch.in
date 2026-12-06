// copied from vcfo-suite/src/lib/outlook/graph-read.ts (owner's own code, 2026-12-07)
// copied from vcfo-suite/src/lib/outlook/mail-extras.ts (owner's own code, 2026-12-07): attachmentFileName, attachmentContentType
/**
 * D-162: the Graph query parts of vcfo's Outlook mail and calendar reading, for the `outlook` connector. Every path
 * starts at `/me`, so the token only ever reaches its owner's mailbox (no `/users/{id}` call, as in vcfo). Adapted to
 * FINORCH: vcfo's `getJson(access, url)` is `graphJson(ctx, path)` (run-tool adds the token, Graph host only); these
 * helpers only build queries. outlook.ts saves what Graph returns in the vault (R2: the brain gets names and counts).
 */

export const IST = "India Standard Time";

export interface MailSearch {
  /** Free words, for example "MGT-7 Kestrel". */
  query?: string;
  /** Calendar days, `YYYY-MM-DD`, both inclusive. */
  fromDate?: string;
  toDate?: string;
  top: number;
}

/** A KQL term cannot hold a double quote: it would end the whole `$search` string. */
export const kqlSafe = (value: string) => value.replace(/["\\]/g, " ").replace(/\s+/g, " ").trim();

export const dayAfter = (day: string) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

export const SUMMARY_FIELDS = "id,subject,from,receivedDateTime,bodyPreview,hasAttachments";

/**
 * The query of a search in the person's own mailbox. With words, Graph's `$search` (KQL) is used, which also takes
 * the date range (`received>=`), and returns the best matches first. With none, the newest messages in the range
 * come back by date.
 */
export function mailSearchQuery(input: MailSearch): string {
  const params = new URLSearchParams({ $top: String(input.top), $select: SUMMARY_FIELDS });
  const words = kqlSafe(input.query ?? "");
  if (words) {
    const terms = [
      words,
      input.fromDate ? `received>=${input.fromDate}` : "",
      input.toDate ? `received<${dayAfter(input.toDate)}` : "",
    ].filter(Boolean);
    params.set("$search", `"${terms.join(" ")}"`);
  } else {
    const filters = [
      input.fromDate ? `receivedDateTime ge ${input.fromDate}T00:00:00+05:30` : "",
      input.toDate ? `receivedDateTime lt ${dayAfter(input.toDate)}T00:00:00+05:30` : "",
    ].filter(Boolean);
    if (filters.length > 0) params.set("$filter", filters.join(" and "));
    params.set("$orderby", "receivedDateTime desc");
  }
  return `/me/messages?${params.toString()}`;
}

/** The attachments' list of one message: names, types and sizes only (`$select` leaves out the bytes). */
export const attachmentListPath = (messagePath: string) => `${messagePath}/attachments?$select=id,name,contentType,size,isInline&$top=20`;

/** The person's own calendar between two calendar days (both inclusive), in India time. */
export function calendarQuery(input: { fromDate: string; toDate: string; top: number }): string {
  const params = new URLSearchParams({
    // Without an offset Graph reads these as UTC; the days are Indian calendar days.
    startDateTime: `${input.fromDate}T00:00:00+05:30`,
    endDateTime: `${dayAfter(input.toDate)}T00:00:00+05:30`,
    $select: "id,subject,start,end,location,organizer,isAllDay,isCancelled,isOnlineMeeting",
    $orderby: "start/dateTime",
    $top: String(input.top),
  });
  return `/me/calendarView?${params.toString()}`;
}
export const CALENDAR_PREFER = `outlook.timezone="${IST}"`;

/** A content type Graph will accept, or the generic binary type. */
export function attachmentContentType(value: string | null | undefined): string {
  const v = (value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(v) ? v : "application/octet-stream";
}

/** A file name safe for a mail client: no path, no control characters. */
export function attachmentFileName(value: string): string {
  const base = value.split(/[/\\]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex -- control characters are what this strips
  return base.replace(/[\u0000-\u001f\u007f]+/g, "").trim().slice(0, 150) || "attachment";
}
