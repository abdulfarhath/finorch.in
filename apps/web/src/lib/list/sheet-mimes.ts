/** #6: the session file types a list can read (CSV and XLSX). Its own small module so the router does not load the driver. */
import { XLSX_MIME } from "./sheet";

export const SHEET_MIMES: readonly string[] = ["text/csv", XLSX_MIME];
