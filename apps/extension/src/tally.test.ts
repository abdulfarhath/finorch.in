// C3a TallyPrime (D-157): whitelist, XML -> rows, CSV, timeouts and caps. Fake data only; fetch is mocked (no network).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TALLY_ORIGINS, finalManifest } from "./manifest.ts";
import { type TallyFetch, csvCell, isWhitelisted, parseTally, postTally, tallyExport, tallyTest, tallyXml, toCsv, xmlText } from "./tally.ts";

const IMPORT_VOUCHER =
  `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>` +
  `<REQUESTDATA><TALLYMESSAGE xmlns:UDF="TallyUDF"><VOUCHER VCHTYPE="Payment" ACTION="Create"><AMOUNT>-100</AMOUNT></VOUCHER></TALLYMESSAGE></REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

const COMPANIES = `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="Demo Traders Pvt Ltd"><NAME>Demo Traders Pvt Ltd</NAME></COMPANY><COMPANY NAME="Sample &amp; Sons"><NAME>Sample &amp; Sons</NAME></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`;
const LEDGERS =
  `<ENVELOPE><BODY><DATA><COLLECTION>` +
  `<LEDGER NAME="Cash" RESERVEDNAME=""><PARENT TYPE="String">Cash-in-Hand</PARENT><OPENINGBALANCE TYPE="Amount">-1000.00</OPENINGBALANCE><CLOSINGBALANCE TYPE="Amount">-2500.50</CLOSINGBALANCE></LEDGER>` +
  `<LEDGER NAME="Test Party, &quot;A&quot;"><PARENT>Sundry Debtors</PARENT><OPENINGBALANCE></OPENINGBALANCE><CLOSINGBALANCE>1200.00</CLOSINGBALANCE><LANGUAGENAME.LIST><NAME.LIST><NAME>Alias X</NAME></NAME.LIST></LANGUAGENAME.LIST></LEDGER>` +
  `<LEDGER NAME="=SUM(A1)"><PARENT>Indirect Expenses&#4;</PARENT><CLOSINGBALANCE>0</CLOSINGBALANCE></LEDGER>` +
  `</COLLECTION></DATA></BODY></ENVELOPE>`;
const DAYBOOK =
  `<ENVELOPE><BODY><DATA><COLLECTION>` +
  `<VOUCHER REMOTEID="x1" VCHTYPE="Sales" ACTION="Create"><DATE TYPE="Date">20260401</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>1</VOUCHERNUMBER><PARTYLEDGERNAME>Test Party</PARTYLEDGERNAME><AMOUNT>5900.00</AMOUNT><NARRATION>Line one
line two</NARRATION><ALLLEDGERENTRIES.LIST><AMOUNT>-5000.00</AMOUNT></ALLLEDGERENTRIES.LIST></VOUCHER>` +
  `<VOUCHER VCHTYPE="Receipt"><DATE>20260402</DATE><VOUCHERNUMBER>2</VOUCHERNUMBER><AMOUNT>-5900.00</AMOUNT></VOUCHER>` +
  `</COLLECTION></DATA></BODY></ENVELOPE>`;

type Call = { url: string; body: string };
function mockFetch(answer: string | (() => Promise<Response>), calls: Call[] = []): TallyFetch {
  return async (url, init) => {
    calls.push({ url, body: init.body });
    return typeof answer === "string" ? new Response(answer, { status: 200 }) : answer();
  };
}

test("whitelist: only the three read requests; an import / create voucher is refused before any network use", async () => {
  for (const b of [tallyXml("companies"), tallyXml("ledgers"), tallyXml("daybook", "2026-04-01", "2026-04-30")]) {
    assert.equal(isWhitelisted(b), true);
    assert.match(b, /<TALLYREQUEST>Export<\/TALLYREQUEST>/);
  }
  assert.equal(isWhitelisted(IMPORT_VOUCHER), false);
  assert.equal(isWhitelisted(tallyXml("ledgers").replace("Ledger", "Voucher")), false, "an edited template is not on the list");
  assert.equal(isWhitelisted(tallyXml("ledgers").replace("</ENVELOPE>", "<TALLYMESSAGE/></ENVELOPE>")), false);
  assert.throws(() => tallyXml("daybook"), /not a whitelisted/);
  assert.throws(() => tallyXml("daybook", "2026-04-01", "x<TALLYMESSAGE>"), /not a whitelisted/);
  assert.throws(() => tallyXml("import" as never), /not a whitelisted/);
  const calls: Call[] = [];
  await assert.rejects(postTally(IMPORT_VOUCHER, mockFetch(COMPANIES, calls)), /refused/);
  assert.equal(calls.length, 0, "fetch never called for a write request");
});

test("XML -> rows: companies, ledgers (entities, nested lists, control chars), day book (dates, nested amounts)", () => {
  const c = parseTally("companies", COMPANIES);
  assert.ok(c.ok);
  assert.deepEqual(c.table.rows, [["Demo Traders Pvt Ltd"], ["Sample & Sons"]]);
  const l = parseTally("ledgers", LEDGERS);
  assert.ok(l.ok);
  assert.deepEqual(l.table.columns, ["name", "group", "opening_balance", "closing_balance"]);
  assert.deepEqual(l.table.rows, [
    ["Cash", "Cash-in-Hand", "-1000.00", "-2500.50"],
    ['Test Party, "A"', "Sundry Debtors", "", "1200.00"],
    ["=SUM(A1)", "Indirect Expenses", "", "0"],
  ]);
  const d = parseTally("daybook", DAYBOOK);
  assert.ok(d.ok);
  assert.deepEqual(d.table.rows, [
    ["2026-04-01", "Sales", "1", "Test Party", "5900.00", "Line one line two"],
    ["2026-04-02", "Receipt", "2", "", "-5900.00", ""],
  ]);
  assert.deepEqual(parseTally("ledgers", "<ENVELOPE><LINEERROR>Could not find Report</LINEERROR></ENVELOPE>"), { ok: false, error: "tally_error" });
  assert.deepEqual(parseTally("ledgers", "<html>hello</html>"), { ok: false, error: "bad_reply" });
  assert.equal(xmlText("a &#x41; &#66; &lt;b&gt; &unknown;"), "a A B <b> &unknown;");
});

test("CSV: quoted cells, CRLF, BOM, formula guard that keeps negative numbers", () => {
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('a "b", c'), '"a ""b"", c"');
  assert.equal(csvCell("-1000.00"), "-1000.00");
  assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvCell("+91 999"), "'+91 999");
  assert.equal(csvCell("@x"), "'@x");
  assert.equal(csvCell("-x"), "'-x");
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
  assert.equal(toCsv({ columns: ["name", "amount"], rows: [["Cash", "-1.00"], ["A, B", "2"]] }), '\uFEFFname,amount\r\nCash,-1.00\r\n"A, B",2\r\n');
});

test("test: count only; no company open; Tally closed; timeout; too big; bad HTTP status", async () => {
  const calls: Call[] = [];
  assert.deepEqual(await tallyTest(mockFetch(COMPANIES, calls)), { ok: true, companies: 2 });
  assert.equal(calls[0].url, "http://127.0.0.1:9000/");
  assert.equal(calls[0].body, tallyXml("companies"));
  assert.deepEqual(await tallyTest(mockFetch("<ENVELOPE><BODY><DATA><COLLECTION/></DATA></BODY></ENVELOPE>")), { ok: false, error: "no_company" });
  assert.deepEqual(await tallyTest(mockFetch(() => Promise.reject(new TypeError("Failed to fetch")))), { ok: false, error: "not_reachable" });
  const never: TallyFetch = (_u, init) => new Promise((_r, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  assert.deepEqual(await tallyTest(never, { timeoutMs: 20 }), { ok: false, error: "timeout" });
  assert.deepEqual(await tallyTest(mockFetch(async () => new Response("x", { status: 500 }))), { ok: false, error: "bad_reply" });
  const big = await postTally(tallyXml("ledgers"), mockFetch(LEDGERS), { maxBytes: 100 });
  assert.deepEqual(big, { ok: false, error: "too_big" });
  const declared = await postTally(tallyXml("ledgers"), mockFetch(async () => new Response("<ENVELOPE/>", { headers: { "content-length": "999999999" } })));
  assert.deepEqual(declared, { ok: false, error: "too_big" });
});

test("export: a CSV file with its value name; the summary is the name, rows and columns", async () => {
  const calls: Call[] = [];
  const r = await tallyExport({ t: "tally_export", kind: "daybook", from: "2026-04-01", to: "2026-04-30" }, mockFetch(DAYBOOK, calls), "2026-12-06");
  assert.ok(r.ok);
  assert.match(calls[0].body, /<SVFROMDATE>20260401<\/SVFROMDATE><SVTODATE>20260430<\/SVTODATE>/);
  assert.equal(r.file.name, "file.tally_daybook");
  assert.equal(r.file.file_name, "tally-daybook-2026-04-01-2026-04-30.csv");
  assert.equal(r.file.rows, 2);
  assert.deepEqual(r.file.columns, ["date", "voucher_type", "voucher_number", "party", "amount", "narration"]);
  assert.match(r.file.csv, /^\uFEFFdate,voucher_type/);
  const l = await tallyExport({ t: "tally_export", kind: "ledgers" }, mockFetch(LEDGERS), "2026-12-06");
  assert.ok(l.ok);
  assert.equal(l.file.file_name, "tally-ledgers-2026-12-06.csv");
  assert.match(l.file.csv, /'=SUM\(A1\)/);
});

test("export: the CSV cap counts UTF-8 bytes (the upload route's 10 MB), not characters", async () => {
  const hindi = `<ENVELOPE><BODY><DATA><COLLECTION><COMPANY NAME="x"><NAME>${"क".repeat(20)}</NAME></COMPANY></COLLECTION></DATA></BODY></ENVELOPE>`;
  const ok = await tallyExport({ t: "tally_export", kind: "companies" }, mockFetch(hindi), "2026-12-06");
  assert.ok(ok.ok);
  const chars = ok.file.csv.length;
  const bytes = new TextEncoder().encode(ok.file.csv).byteLength;
  assert.ok(bytes > chars + 30, "3 bytes a letter");
  const capped = await tallyExport({ t: "tally_export", kind: "companies" }, mockFetch(hindi), "2026-12-06", { maxCsvBytes: chars + 5 });
  assert.deepEqual(capped, { ok: false, error: "too_big" }, "fits in characters, too big in bytes");
});

test("manifest: the Tally origins are optional in both builds (never at install) and allowed in connect-src", () => {
  const raw = readFileSync(new URL("../static/manifest.json", import.meta.url), "utf8");
  for (const siteAccess of ["all", "ask"] as const) {
    const m = finalManifest(raw, { appOrigin: "http://localhost:3100", wsOrigin: "ws://localhost:3100", siteAccess });
    for (const o of TALLY_ORIGINS) {
      assert.ok(m.optional_host_permissions?.includes(o), `${siteAccess}: ${o} optional`);
      assert.ok(!m.host_permissions.includes(o), `${siteAccess}: ${o} not at install`);
    }
    assert.match(m.content_security_policy.extension_pages, /connect-src http:\/\/localhost:3100 ws:\/\/localhost:3100 http:\/\/localhost:9000 http:\/\/127\.0\.0\.1:9000;/);
    assert.ok(!m.host_permissions.includes("<all_urls>"));
    // Chrome patterns without a port match every port: no install grant may cover the origin the worker fetches.
    const covers127 = (p: string) => /^(\*|http):\/\/(\*|127\.0\.0\.1)(:(\*|9000))?\//.test(p);
    assert.deepEqual(m.host_permissions.filter(covers127), [], `${siteAccess}: 127.0.0.1:9000 never granted at install`);
  }
  const all = finalManifest(raw, { appOrigin: "http://localhost:3100", wsOrigin: "ws://localhost:3100", siteAccess: "all" });
  assert.ok(all.host_permissions.includes("https://*/*"), "all: sites at install as before (D-96)");
  const ask = finalManifest(raw, { appOrigin: "https://app.example.in", wsOrigin: "wss://app.example.in", siteAccess: "ask" });
  assert.deepEqual(ask.host_permissions, ["https://app.example.in/*"]);
});
