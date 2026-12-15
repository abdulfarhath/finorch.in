// Live run 4 (15 Dec): synthetic copies of public practice pages the live run used (the-internet.herokuapp.com), served by the
// bench on books.test. Synthetic only: no network. The table rows are the practice site's own demo data (fictional people).
import { esc, layout } from "./pages.ts";

/** /tables, table 1 ("Example 1"): who owes the most is Jason Doe ($100.00). Table 2 holds the same rows with class names. */
export const DUES = [
  { last: "Smith", first: "John", email: "jsmith@gmail.com", due: "$50.00", web: "http://www.jsmith.com" },
  { last: "Bach", first: "Frank", email: "fbach@yahoo.com", due: "$51.00", web: "http://www.frank.com" },
  { last: "Doe", first: "Jason", email: "jdoe@hotmail.com", due: "$100.00", web: "http://www.jdoe.com" },
  { last: "Conway", first: "Tim", email: "tconway@earthlink.net", due: "$50.00", web: "http://www.timconway.com" },
] as const;

function duesTable(id: string, classes: boolean): string {
  const th = (cls: string, t: string) => `<th${classes ? ` class="${cls}"` : ""}><span${classes ? ` class="${cls}"` : ""}>${t}</span></th>`;
  const td = (cls: string, t: string) => `<td${classes ? ` class="${cls}"` : ""}>${esc(t)}</td>`;
  const rows = DUES.map((d) => `<tr>${td("last-name", d.last)}${td("first-name", d.first)}${td("email", d.email)}${td("dues", d.due)}${td("web-site", d.web)}<td${classes ? ' class="action"' : ""}><a href="#edit">edit</a> <a href="#delete">delete</a></td></tr>`).join("");
  return `<table id="${id}" class="tablesorter"><thead><tr>${th("last-name", "Last Name")}${th("first-name", "First Name")}${th("email", "Email")}${th("dues", "Due")}${th("web-site", "Web Site")}${th("action", "Action")}</tr></thead><tbody>${rows}</tbody></table>`;
}

export function tablesPage(): { html: string; status: number } {
  const body = `<h3>Data Tables</h3>
<p>Often times when you see a table it contains data which is sortable -- sometimes with actions that can be taken within each row.</p>
<h4>Example 1</h4><p>No Class or ID attributes to signify groupings of rows and columns</p>${duesTable("table1", false)}
<h4>Example 2</h4><p>Class and ID attributes to signify groupings of rows and columns</p>${duesTable("table2", true)}`;
  return { html: layout("The Internet", body), status: 200 };
}
