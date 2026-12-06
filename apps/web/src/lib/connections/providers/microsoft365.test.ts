/**
 * D-162: the Microsoft 365 tools added on top of the first Outlook / OneDrive set, with the tests ported from the
 * owner's firm-os (tests/integration/microsoft.test.ts, sharepointRead.test.ts: vitest -> node:test) and new tests
 * for Microsoft Contacts and Teams. No network: Graph and the download host are the copied firm-os `stubFetch`.
 * Every test also checks R2/R3: the brain and the cards get value names, file names and counts, never a value.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { before, test } from "node:test";
import { CONNECTORS } from "@orchesh/shared";
import type { ConnectorDeps, ConnectorOutcome } from "../run-tool";
import type { ConnStore } from "../tokens";
import { json, stubFetch, type Call, type Route } from "./graph-harness";

const ACCESS = "ACCESS-TOKEN-aaaaaaaa";
const GRAPH = "https://graph.microsoft.com/v1.0";
const env = { MS_CLIENT_ID: "ms-client-id", MS_CLIENT_SECRET: "ms-client-secret-zz" };
// Values that must never reach the brain or a card.
const SECRETS = [ACCESS, "Kanoo", "Ravi Kumar", "ravi@acme.example", "3CEB", "b!DRIVE-1", "ITEM1", "120000", "Zenith", "19:chan", "team-guid-1", "AAMkMAIL1"];

let reg: typeof import("../index");
let run: typeof import("../run-tool");
const vault = new Map<string, { label: string; value: string }>();
const files = new Map<string, { fileName: string; mime: string; bytes: Buffer }>();
const asked: { tool: string; input: unknown }[] = [];
const out: string[] = [];

/** Deps of one test: its own fake Graph. */
function depsWith(routes: Route[]): { deps: ConnectorDeps; calls: Call[] } {
  const auth: Route = (c) => {
    const u = new URL(c.url);
    if (u.host === "graph.microsoft.com" && new Headers(c.init.headers).get("authorization") !== `Bearer ${ACCESS}`) return json({ error: "no token" }, 401);
    return undefined;
  };
  const stub = stubFetch(auth, ...routes);
  const deps: ConnectorDeps = {
    store: { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore,
    userId: "u1", sessionId: "s1", chatId: "c1",
    available: async () => ["outlook", "onedrive", "microsoft-contacts", "teams"].flatMap((p) => reg.toolsFor([p]).map((tool) => ({
      tool, provider: p, app: reg.providerById(p)!.name!, apiHosts: reg.providerById(p)!.apiHosts ?? [],
    }))),
    putValue: async (name, label, value) => { vault.set(name, { label, value }); return name; },
    putFile: async (name, fileName, mime, bytes) => { files.set(name, { fileName, mime, bytes }); },
    getValue: async (name) => vault.get(name)?.value ?? null,
    fileOf: async (name) => files.get(name) ?? null,
    stamps: async (names) => new Map(names.flatMap((n) => {
      const v = vault.get(n);
      return v ? [[n, { label: v.label, stamp: createHash("sha256").update(v.value).digest("hex") }] as const] : [];
    })),
    createCall: async (tool, input) => { asked.push({ tool, input }); return "call-1"; },
    token: async () => ACCESS,
    fetch: stub.fetchImpl,
    env,
  };
  return { deps, calls: stub.calls };
}

const keep = (x: ConnectorOutcome) => { out.push(JSON.stringify(x)); return x; };
const use = (deps: ConnectorDeps, tool: string, input: unknown) => run.useConnector(deps, { tool, input }).then(keep);
const graph = (path: RegExp, reply: unknown, status = 200): Route => (c) => (c.url.startsWith(GRAPH) && path.test(decodeURIComponent(c.url)) ? json(reply, status) : undefined);
const ok = (r: ConnectorOutcome) => { assert.ok(r.ok, JSON.stringify(r)); return r as Extract<ConnectorOutcome, { ok: true }>; };
const graphCalls = (calls: Call[]) => calls.filter((c) => c.url.startsWith(GRAPH));
const MAIL = { id: "AAMkMAIL1", subject: "Kanoo 3CEB", from: { emailAddress: { name: "Ravi Kumar", address: "ravi@acme.example" } }, receivedDateTime: "2026-12-01T00:00:00Z", bodyPreview: "fee 120000" };

before(async () => {
  reg = await import("../index");
  run = await import("../run-tool");
});

test("D-162: the four Microsoft cards are built (state connected), registered, and not set up without both env names", () => {
  for (const id of ["outlook", "onedrive", "microsoft-contacts", "teams"]) {
    assert.equal(CONNECTORS.find((c) => c.id === id)?.state, "connected", id);
    const p = reg.providerById(id)!;
    assert.ok(p, `${id} registered`);
    assert.equal(p.clientIdEnv, "MS_CLIENT_ID");
    assert.equal(p.clientSecretEnv, "MS_CLIENT_SECRET");
    assert.deepEqual(p.apiHosts, ["graph.microsoft.com"]);
    assert.equal(p.pkce, true);
    assert.equal(reg.providerReady(id, env), true);
    assert.equal(reg.providerReady(id, {}), false);
    assert.equal(reg.providerReady(id, { MS_CLIENT_ID: "x" }), false);
    assert.equal(p.refreshParams?.scope, p.scopes.join(" "), "Microsoft wants the scopes again in a refresh");
  }
  assert.deepEqual(reg.providerById("microsoft-contacts")!.scopes, ["openid", "email", "offline_access", "User.Read", "Contacts.Read", "People.Read"]);
  assert.deepEqual(reg.providerById("teams")!.scopes, [
    "openid", "email", "offline_access", "User.Read", "Team.ReadBasic.All", "Channel.ReadBasic.All", "ChannelMessage.Send", "Chat.ReadBasic", "ChatMessage.Send",
  ]);
  assert.deepEqual(reg.toolsFor(["microsoft-contacts"]).map((t) => [t.name, t.kind]), [["microsoft-contacts.search", "read"], ["microsoft-contacts.list", "read"]]);
  assert.deepEqual(reg.toolsFor(["teams"]).map((t) => [t.name, t.kind]), [["teams.list_channels", "read"], ["teams.list_chats", "read"], ["teams.post", "send"]]);
  // Every catalog card in state "connected" (except the custom MCP one) has a registered provider.
  for (const c of CONNECTORS.filter((x) => x.state === "connected" && x.id !== "mcp")) assert.ok(reg.providerById(c.id), c.id);
});

// firm-os: "searches the mailbox with a quoted, cleaned phrase"
test("D-162: outlook.search: a quoted, cleaned phrase ($search, no $orderby); days only use $filter by date (vcfo)", async () => {
  const { deps, calls } = depsWith([graph(/\/me\/messages\?/, { value: [MAIL] })]);
  const r = ok(await use(deps, "outlook.search", { query: ' Kanoo "3CEB" ' }));
  assert.equal(r.summary, "Found 1 mail.");
  assert.deepEqual(r.stored, [{ name: "session.outlook_mail_1", label: "Mail found 1 (Outlook)" }]);
  const url = decodeURIComponent(calls.at(-1)!.url).replace(/\+/g, " ");
  assert.ok(url.includes('$search="Kanoo 3CEB"'), url);
  assert.ok(!url.includes("$orderby"));
  assert.equal(JSON.parse(vault.get("session.outlook_mail_1")!.value).id, "AAMkMAIL1", "the Graph id is in the vault only");

  ok(await use(deps, "outlook.search", { query: "Kanoo", from: "2026-11-01", to: "2026-11-30" }));
  const dated = decodeURIComponent(calls.at(-1)!.url).replace(/\+/g, " ");
  assert.ok(dated.includes('$search="Kanoo received>=2026-11-01 received<2026-12-01"'), dated);
  ok(await use(deps, "outlook.search", { from: "2026-11-01", to: "2026-11-30" }));
  const byDate = decodeURIComponent(calls.at(-1)!.url).replace(/\+/g, " ");
  assert.ok(byDate.includes("$filter=receivedDateTime ge 2026-11-01T00:00:00 05:30 and receivedDateTime lt 2026-12-01T00:00:00 05:30"), byDate);
  assert.ok(byDate.includes("$orderby=receivedDateTime desc"));
});

// firm-os: "refuses a mail or file search that is too short or too long, and calls nothing"
test("D-162: a search that is too short, too long or empty is refused, and nothing is called", async () => {
  const { deps, calls } = depsWith([]);
  assert.match(ok(await use(deps, "outlook.search", { query: "a" })).summary, /2 to 120/);
  assert.equal((await use(deps, "outlook.search", { query: "x".repeat(121) })).ok, false, "zod: max 120");
  assert.match(ok(await use(deps, "outlook.search", {})).summary, /search words or days/);
  assert.match(ok(await use(deps, "outlook.search", { from: "2026-12-02", to: "2026-12-01" })).summary, /first day is after/);
  assert.equal((await use(deps, "outlook.search", { from: "2026-02-30" })).ok, false, "not a real day");
  assert.match(ok(await use(deps, "onedrive.search_all", { query: "'" })).summary, /2 to 120/);
  assert.match(ok(await use(deps, "microsoft-contacts.search", { query: " " })).summary, /2 to 120/);
  assert.equal(graphCalls(calls).length, 0);
});

test("D-162: outlook.save_attachments keeps the real files (not inline pictures, not attached mails) as session files", async () => {
  vault.set("session.outlook_mail_1", { label: "Mail 1", value: JSON.stringify({ k: "outlook_mail", id: "AAMkMAIL1" }) });
  const pdf = Buffer.from("%PDF-1.7 fee 120000");
  const { deps, calls } = depsWith([
    graph(/\/me\/messages\/AAMkMAIL1\/attachments\?/, { value: [
      { "@odata.type": "#microsoft.graph.fileAttachment", id: "A1", name: "fees.pdf", contentType: "application/pdf", size: pdf.length },
      { "@odata.type": "#microsoft.graph.fileAttachment", id: "A2", name: "logo.png", contentType: "image/png", size: 10, isInline: true },
      { "@odata.type": "#microsoft.graph.itemAttachment", id: "A3", name: "fwd", size: 10 },
      { "@odata.type": "#microsoft.graph.fileAttachment", id: "A4", name: "tool.exe", contentType: "application/x-msdownload", size: 4 },
    ] }),
    graph(/\/attachments\/A1$/, { contentBytes: pdf.toString("base64") }),
    graph(/\/attachments\/A4$/, { contentBytes: Buffer.from("MZ\x90\x00").toString("base64") }),
  ]);
  const r = ok(await use(deps, "outlook.save_attachments", { mail: "session.outlook_mail_1" }));
  assert.equal(r.summary, "Saved 1 attached file. Did not keep 1: too large or a type FINORCH does not keep.");
  assert.deepEqual(r.stored, [{ name: "file.outlook_mail_1_file_1", label: "fees.pdf" }]);
  assert.deepEqual(files.get("file.outlook_mail_1_file_1")!.bytes, pdf);
  const list = calls.find((c) => c.url.includes("/attachments?"))!;
  assert.ok(decodeURIComponent(list.url).includes("$select=id,name,contentType,size,isInline"), "the list asks no bytes (vcfo)");
  assert.ok(!calls.some((c) => /attachments\/A[23]$/.test(c.url)), "an inline picture or attached mail is not fetched");
  vault.set("session.typed", { label: "typed", value: "AAMkMAIL1" });
  assert.match(ok(await use(deps, "outlook.save_attachments", { mail: "session.typed" })).summary, /not an Outlook mail/, "a typed value is not a ref");
});

test("D-162: outlook.calendar asks Graph in India time between two days; more than 31 days is refused first", async () => {
  const { deps, calls } = depsWith([graph(/\/me\/calendarView\?/, { value: [{ id: "E1", subject: "Kanoo 3CEB review", start: { dateTime: "2026-12-03T10:00:00" }, end: { dateTime: "2026-12-03T11:00:00" }, organizer: MAIL.from }] })]);
  const r = ok(await use(deps, "outlook.calendar", { from: "2026-12-01", to: "2026-12-07" }));
  assert.equal(r.summary, "Read 1 calendar item.");
  assert.deepEqual(r.stored, [{ name: "session.outlook_event_1", label: "Calendar item 1 (Outlook)" }]);
  const c = calls.at(-1)!;
  const u = new URL(c.url);
  assert.equal(u.searchParams.get("startDateTime"), "2026-12-01T00:00:00+05:30");
  assert.equal(u.searchParams.get("endDateTime"), "2026-12-08T00:00:00+05:30");
  assert.equal(new Headers(c.init.headers).get("prefer"), 'outlook.timezone="India Standard Time"');
  const n = calls.length;
  assert.match(ok(await use(deps, "outlook.calendar", { from: "2026-01-01", to: "2026-03-01" })).summary, /at most 31 days/);
  assert.match(ok(await use(deps, "outlook.calendar", { from: "2026-12-01", to: "2027-01-01" })).summary, /at most 31 days/, "32 days (both count)");
  assert.equal(calls.length, n);
  assert.equal(ok(await use(deps, "outlook.calendar", { from: "2026-12-01", to: "2026-12-31" })).summary, "Read 1 calendar item.", "31 days is allowed");
});

// firm-os: "creates a draft (never sends)"
test("D-162: outlook.prepare_mail makes a mail in Drafts (never sends); outlook.send_mail asks first and sends on Yes", async () => {
  vault.set("session.client_email", { label: "Client mail address", value: "ravi@acme.example" });
  vault.set("session.mail_subject", { label: "Subject", value: "Kanoo 3CEB" });
  vault.set("session.reply_text", { label: "Mail text", value: "Fee is 120000." });
  const { deps, calls } = depsWith([
    (c) => (c.url === `${GRAPH}/me/messages` && c.init.method === "POST" ? json({ id: "AAMkNEW1", isDraft: true }, 201) : undefined),
    (c) => (c.url === `${GRAPH}/me/messages/AAMkNEW1/send` && c.init.method === "POST" ? new Response(null, { status: 202 }) : undefined),
  ]);
  const r = ok(await use(deps, "outlook.prepare_mail", { to: "session.client_email", subject: "session.mail_subject", text: "session.reply_text" }));
  assert.equal(r.summary, "Prepared 1 mail in Outlook. It is not sent.");
  const post = calls.find((c) => c.url === `${GRAPH}/me/messages`)!;
  assert.deepEqual(JSON.parse(post.body), { subject: "Kanoo 3CEB", body: { contentType: "Text", content: "Fee is 120000." }, toRecipients: [{ emailAddress: { address: "ravi@acme.example" } }] });
  assert.ok(!calls.some((c) => /sendMail|\/send$/.test(c.url)), "prepare never sends");
  assert.deepEqual(r.stored.map((s) => s.name), ["session.reply_text_mail", "session.reply_text_mail_to"]);

  const ask = ok(await use(deps, "outlook.send_mail", { mail: "session.reply_text_mail" }));
  assert.equal(ask.asked, "call-1");
  assert.match(String((ask.card.data as { markdown: string }).markdown), /^Send the prepared mail with Outlook\?/);
  assert.ok(!calls.some((c) => c.url.endsWith("/send")), "nothing sent before Yes");
  const yes = ok(await run.runApproved(deps, asked.at(-1)!).then(keep));
  assert.equal(yes.summary, "Sent 1 mail.");
  assert.ok(calls.some((c) => c.url === `${GRAPH}/me/messages/AAMkNEW1/send`));
  // A reply ref is not a new mail (and the other way round); a bad address is refused before Graph.
  vault.set("session.r", { label: "r", value: JSON.stringify({ k: "outlook_reply", id: "AAMkNEW1" }) });
  const n = calls.length;
  assert.match(ok(await run.runApproved(deps, { tool: "outlook.send_mail", input: { mail: "session.r" } }).then(keep)).summary, /not a prepared Outlook mail/);
  vault.set("session.bad_to", { label: "to", value: "not an address" });
  assert.match(ok(await use(deps, "outlook.prepare_mail", { to: "session.bad_to", subject: "session.mail_subject", text: "session.reply_text" })).summary, /1 to 20 mail addresses/);
  assert.equal(calls.length, n);
});

const HIT = {
  summary: "The <c0>Kanoo</c0> 3CEB for FY 2025-26<ddd/>",
  resource: {
    id: "ITEM1", name: "Fees FY26.pdf", size: 20, file: { mimeType: "application/pdf" },
    webUrl: "https://sbc.sharepoint.com/sites/Tax/Shared%20Documents/Kanoo/Kanoo%203CEB.pdf",
    lastModifiedDateTime: "2026-11-30T10:00:00Z", lastModifiedBy: { user: { displayName: "Ravi Kumar" } },
    parentReference: { driveId: "b!DRIVE-1", id: "PARENT" },
  },
};
const searchRoute = (reply: unknown, status = 200): Route => (c) => (c.url === `${GRAPH}/search/query` && c.init.method === "POST" ? json(reply, status) : undefined);
const DOWNLOAD = "https://sbc.sharepoint.com/sites/Tax/_layouts/15/download.aspx?UniqueId=1&tempauth=T";

// firm-os: "searches every site, OneDrive and shared file with Microsoft Search" + "reads a file by the id a search gave"
test("D-162: onedrive.search_all uses Microsoft Search; the ref keeps the drive, so download reads the SharePoint item", async () => {
  const { deps, calls } = depsWith([
    searchRoute({ value: [{ hitsContainers: [{ hits: [HIT], total: 1 }] }] }),
    graph(/\/drives\/b!DRIVE-1\/items\/ITEM1$/, { ...HIT.resource, "@microsoft.graph.downloadUrl": DOWNLOAD }),
    (c) => (c.url === DOWNLOAD ? new Response("%PDF-1.7 fee 120000", { status: 200 }) : undefined),
  ]);
  const r = ok(await use(deps, "onedrive.search_all", { query: "Kanoo's 3CEB" }));
  assert.equal(r.summary, "Found 1 file in SharePoint and OneDrive.");
  assert.deepEqual(r.stored, [{ name: "session.onedrive_1", label: "OneDrive: Fees FY26.pdf" }]);
  const sent = JSON.parse(calls.find((c) => c.url.endsWith("/search/query"))!.body) as { requests: { entityTypes: string[]; query: { queryString: string }; size: number }[] };
  assert.deepEqual(sent.requests[0], { entityTypes: ["driveItem"], from: 0, size: 10, query: { queryString: "Kanoo s 3CEB" } });
  const ref = JSON.parse(vault.get("session.onedrive_1")!.value) as Record<string, unknown>;
  assert.equal(ref.drive, "b!DRIVE-1");
  assert.equal(ref.in, "sites/Tax/Shared Documents/Kanoo");
  assert.equal(ref.snippet, "The Kanoo 3CEB for FY 2025-26", "the snippet stays in the vault (it is file text)");

  const dl = ok(await use(deps, "onedrive.download", { item: "session.onedrive_1" }));
  assert.equal(dl.summary, "Downloaded 1 file from OneDrive.");
  const hop = calls.find((c) => c.url === DOWNLOAD)!;
  assert.equal(new Headers(hop.init.headers).get("authorization"), null, "no token on the hand-off");
  assert.equal(hop.init.redirect, "manual");
});

// firm-os: "lists what others shared, and falls back to recent files when that list is not answered"
test("D-162: onedrive.shared_with_me lists shared files, and falls back to recent files when Microsoft does not answer", async () => {
  const shared = { value: [{ id: "LOCAL", name: "Board pack.pdf", remoteItem: {
    id: "REMOTE1", name: "Board pack.pdf", webUrl: "https://sbc-my.sharepoint.com/personal/m_sbc_example_com/Documents/Board%20pack.pdf",
    parentReference: { driveId: "b!OTHER" }, shared: { sharedBy: { user: { displayName: "Ravi Kumar" } }, sharedDateTime: "2026-11-29T09:00:00Z" },
  } }] };
  const a = depsWith([graph(/\/me\/drive\/sharedWithMe/, shared)]);
  const r = ok(await use(a.deps, "onedrive.shared_with_me", {}));
  assert.equal(r.summary, "Found 1 shared file.");
  const ref = JSON.parse(vault.get("session.onedrive_1")!.value) as Record<string, unknown>;
  assert.deepEqual([ref.id, ref.drive, ref.in, ref.sharedBy], ["REMOTE1", "b!OTHER", "OneDrive/Documents", "Ravi Kumar"]);

  const b = depsWith([graph(/\/me\/drive\/sharedWithMe/, { error: "gone" }, 410), searchRoute({ value: [{ hitsContainers: [{ hits: [HIT] }] }] })]);
  const f = ok(await use(b.deps, "onedrive.shared_with_me", {}));
  assert.equal(f.summary, "Microsoft did not give the shared list. Found the newest file instead.");
  const sent = JSON.parse(b.calls.find((c) => c.url.endsWith("/search/query"))!.body) as { requests: { sortProperties: unknown[] }[] };
  assert.deepEqual(sent.requests[0]!.sortProperties, [{ name: "lastModifiedDateTime", isDescending: true }]);
});

// firm-os: "opens a folder behind a pasted SharePoint link, and refuses a link elsewhere without calling Microsoft"
test("D-162: onedrive.open_link opens the item behind a SharePoint link; a link elsewhere is refused without a call", async () => {
  const link = "https://sbc.sharepoint.com/sites/Tax/Shared%20Documents/Kanoo";
  const share = `u!${Buffer.from(new URL(link).toString(), "utf8").toString("base64url")}`;
  const { deps, calls } = depsWith([
    (c) => (c.url.startsWith(`${GRAPH}/shares/${share}/driveItem?`) ? json({ id: "F", name: "Client folder", folder: {}, parentReference: { driveId: "D" } }) : undefined),
    graph(/\/drives\/D\/items\/F\/children/, { value: [{ id: "C1", name: "Engagement letter.docx", parentReference: { driveId: "D" } }] }),
  ]);
  vault.set("session.pasted", { label: "link", value: link });
  const r = ok(await use(deps, "onedrive.open_link", { link: "session.pasted" }));
  assert.equal(r.summary, "Opened 1 folder.");
  const inside = ok(await use(deps, "onedrive.list", { folder: "session.onedrive_link" }));
  assert.equal(inside.summary, "Found 1 item in OneDrive.");
  assert.ok(calls.at(-1)!.url.startsWith(`${GRAPH}/drives/D/items/F/children?`));
  assert.equal(JSON.parse(vault.get("session.onedrive_1")!.value).drive, "D", "a child keeps its drive");
  assert.equal((await use(deps, "onedrive.open_link", { link })).ok, false, "a raw link in the input is refused (the brain names a value)");
  const n = calls.length;
  for (const bad of ["https://evil.example.com/x", "http://sbc.sharepoint.com/x", "https://user:pw@sbc.sharepoint.com/x", "https://sharepoint.com.evil.example/x", "not a link"]) {
    vault.set("session.bad_link", { label: "link", value: bad });
    assert.match(ok(await use(deps, "onedrive.open_link", { link: "session.bad_link" })).summary, /Only a SharePoint or OneDrive link/, bad);
  }
  assert.equal(calls.length, n);
});

// sharepointRead.test.ts: "stops a hand-off to an address that is not SharePoint, and never calls it" + "stops a second hand-off"
test("D-162: a download link that is not Microsoft's is never called; a second redirect and an oversize stream stop", async () => {
  for (const elsewhere of ["https://evil.example.com/x", "https://sharepoint.com.evil.example/x", "http://contoso.sharepoint.com/x", "https://user:pw@contoso.sharepoint.com/x"]) {
    vault.set("session.onedrive_9", { label: "f", value: JSON.stringify({ k: "onedrive_item", id: "01PDF", kind: "file" }) });
    const { deps, calls } = depsWith([
      graph(/\/me\/drive\/items\/01PDF$/, { id: "01PDF", name: "n.pdf", size: 9, file: { mimeType: "application/pdf" }, "@microsoft.graph.downloadUrl": elsewhere }),
      () => new Response("stolen", { status: 200 }),
    ]);
    const r = await use(deps, "onedrive.download", { item: "session.onedrive_9" });
    assert.deepEqual(r, { ok: false, note: "(That app did not answer. Try again later.)" }, elsewhere);
    assert.deepEqual(calls.filter((c) => !c.url.startsWith(GRAPH)), [], elsewhere);
  }
  const second = depsWith([
    graph(/\/me\/drive\/items\/01PDF$/, { id: "01PDF", name: "n.pdf", size: 9, file: { mimeType: "application/pdf" }, "@microsoft.graph.downloadUrl": DOWNLOAD }),
    (c) => (c.url === DOWNLOAD ? new Response(null, { status: 302, headers: { location: "https://other.sharepoint.com/y" } }) : undefined),
  ]);
  assert.equal((await use(second.deps, "onedrive.download", { item: "session.onedrive_9" })).ok, false);
  assert.ok(!second.calls.some((c) => c.url.includes("other.sharepoint.com")));
  // The size Graph said was small, but the stream is larger: reading stops at 10 MB (firm-os readCappedBytes).
  const big = depsWith([
    graph(/\/me\/drive\/items\/01PDF$/, { id: "01PDF", name: "n.pdf", size: 9, file: { mimeType: "application/pdf" }, "@microsoft.graph.downloadUrl": DOWNLOAD }),
    (c) => (c.url === DOWNLOAD ? new Response(new Uint8Array(10 * 1024 * 1024 + 1)) : undefined),
  ]);
  files.delete("file.onedrive_9");
  assert.match(ok(await use(big.deps, "onedrive.download", { item: "session.onedrive_9" })).summary, /larger than 10 MB/);
  assert.equal(files.has("file.onedrive_9"), false);
});

// firm-os: "maps upstream failures to plain messages with no body text"
test("D-162: a refused Graph call is a plain note with no reply text or token", async () => {
  const { deps } = depsWith([graph(/\/me\/people\?/, { error: { message: `leak ${ACCESS} Kanoo` } }, 403)]);
  const r = await use(deps, "microsoft-contacts.search", { query: "Kanoo" });
  assert.deepEqual(r, { ok: false, note: "(That app did not answer. Try again later.)" });
});

test("D-162: Microsoft Contacts: search people and list contacts; each person and address goes to the vault", async () => {
  const { deps, calls } = depsWith([
    graph(/\/me\/people\?/, { value: [{ displayName: "Ravi Kumar", companyName: "Kanoo", scoredEmailAddresses: [{ address: "ravi@acme.example" }], phones: [{ number: "+91 98450 12345" }] }] }),
    graph(/\/me\/contacts\?/, { value: [{ displayName: "Zenith Mills", emailAddresses: [], mobilePhone: "98450 12345" }, {}] }),
  ]);
  const s = ok(await use(deps, "microsoft-contacts.search", { query: "Ravi" }));
  assert.equal(s.summary, "Found 1 person.");
  assert.deepEqual(s.stored, [{ name: "session.ms_contact_1", label: "Contact 1 (Microsoft)" }, { name: "session.ms_contact_1_email", label: "Mail address of contact 1" }]);
  assert.equal(vault.get("session.ms_contact_1_email")!.value, "ravi@acme.example");
  const u = new URL(calls.at(-1)!.url);
  assert.equal(u.searchParams.get("$search"), '"Ravi"');
  const l = ok(await use(deps, "microsoft-contacts.list", {}));
  assert.equal(l.summary, "Read 1 contact.", "an empty row is skipped");
  assert.deepEqual(JSON.parse(vault.get("session.ms_contact_1")!.value).phones, ["98450 12345"]);
  assert.equal(new URL(calls.at(-1)!.url).searchParams.get("$orderby"), "displayName");
});

test("D-162: Teams: list channels and chats; teams.post asks first (To: the channel name) and posts text on Yes", async () => {
  const { deps, calls } = depsWith([
    graph(/\/me\/joinedTeams/, { value: [{ id: "team-guid-1", displayName: "Tax" }, { id: "bad id!", displayName: "x" }] }),
    graph(/\/teams\/team-guid-1\/channels\?/, { value: [{ id: "19:chan@thread.tacv2", displayName: "General" }] }),
    graph(/\/me\/chats\?/, { value: [{ id: "19:chat@thread.v2", topic: "Ravi Kumar, Zenith", chatType: "group" }] }),
    (c) => (c.init.method === "POST" && /\/messages$/.test(c.url) ? json({ id: "m1" }, 201) : undefined),
  ]);
  const ch = ok(await use(deps, "teams.list_channels", {}));
  assert.equal(ch.summary, "Found 1 channel in Teams.");
  assert.equal(ch.stored[0]!.label, "Teams: Tax / General");
  const chats = ok(await use(deps, "teams.list_chats", {}));
  assert.deepEqual(chats.stored.map((s) => s.label), ["Teams chat 1", "Name of Teams chat 1"], "a chat topic (names) is not a label");
  assert.equal(vault.get("session.teams_chat_1_name")!.value, "Ravi Kumar, Zenith");

  vault.set("session.update", { label: "Update text", value: "Kanoo 3CEB is filed." });
  const ask = ok(await use(deps, "teams.post", { to: "session.teams_channel_1", text: "session.update" }));
  const md = String((ask.card.data as { markdown: string }).markdown);
  assert.match(md, /^Send the message with Microsoft Teams\?/);
  assert.match(md, /To: Tax \/ General/);
  assert.ok(!calls.some((c) => c.init.method === "POST"), "nothing posted before Yes");
  ok(await run.runApproved(deps, asked.at(-1)!).then(keep));
  const p1 = calls.filter((c) => c.init.method === "POST").at(-1)!;
  assert.equal(decodeURIComponent(p1.url), `${GRAPH}/teams/team-guid-1/channels/19:chan@thread.tacv2/messages`);
  assert.deepEqual(JSON.parse(p1.body), { body: { contentType: "text", content: "Kanoo 3CEB is filed." } });
  const yes2 = ok(await run.runApproved(deps, { tool: "teams.post", input: { to: "session.teams_chat_1", text: "session.update" } }).then(keep));
  assert.equal(yes2.summary, "Posted 1 message in Teams.");
  assert.equal(decodeURIComponent(calls.filter((c) => c.init.method === "POST").at(-1)!.url), `${GRAPH}/chats/19:chat@thread.v2/messages`);
  // A typed value or an Outlook ref is not a Teams place.
  vault.set("session.fake", { label: "x", value: JSON.stringify({ k: "outlook_mail", id: "x" }) });
  assert.match(ok(await run.runApproved(deps, { tool: "teams.post", input: { to: "session.fake", text: "session.update" } }).then(keep)).summary, /not a Teams channel or chat/);
});

test("D-162: nothing the brain or a card got holds a subject, name, address, amount, Graph id, drive id or token", () => {
  const all = out.join("\n");
  assert.ok(out.length > 25);
  // The approve card's "To:" line is for the user (the brain reads only the first line): leave it out here.
  const brainView = all.replace(/To: [^"\\]*/g, "To: …");
  for (const s of SECRETS) assert.ok(!brainView.includes(s), `"${s}" leaked`);
});

// review fix: a tool must not put a file where other people see it without a Yes.
test("D-162: onedrive.upload takes no folder: it writes only to the top of the user's own drive", async () => {
  const { deps, calls } = depsWith([
    (c) => (c.init.method === "PUT" ? json({ id: "NEWITEM", name: "r.pdf", file: { mimeType: "application/pdf" } }, 201) : undefined),
  ]);
  files.set("file.r", { fileName: "r.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7 r") });
  vault.set("session.own_dir", { label: "OneDrive folder: Mine", value: JSON.stringify({ k: "onedrive_item", id: "DIR8", drive: "b!own-drive", kind: "dir" }) });
  assert.equal((await use(deps, "onedrive.upload", { file: "file.r", folder: "session.own_dir" })).ok, false, "no folder on the private tool");
  assert.equal(calls.length, 0);
  const own = ok(await use(deps, "onedrive.upload", { file: "file.r" }));
  assert.equal(own.summary, "Uploaded 1 file to OneDrive.");
  assert.equal(own.asked, undefined, "no Yes for a private upload");
  assert.equal(decodeURIComponent(new URL(calls.find((c) => c.init.method === "PUT")!.url).pathname), "/v1.0/me/drive/root:/r.pdf:/content");
});

test("review: onedrive.upload_shared (SharePoint or any folder) asks Yes first, then uploads into that drive (shortcut 294)", async () => {
  const { deps, calls } = depsWith([
    (c) => (c.init.method === "PUT" ? json({ id: "NEWITEM", name: "r.pdf", file: { mimeType: "application/pdf" }, parentReference: { driveId: "b!DRIVE-1" } }, 201) : undefined),
  ]);
  files.set("file.r", { fileName: "r.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7 r") });
  vault.set("session.sp_dir", { label: "OneDrive folder: Tax", value: JSON.stringify({ k: "onedrive_item", id: "DIR9", drive: "b!DRIVE-1", kind: "dir" }) });
  vault.set("session.a_file", { label: "OneDrive: a.pdf", value: JSON.stringify({ k: "onedrive_item", id: "F1", kind: "file" }) });
  const puts = () => calls.filter((c) => c.init.method === "PUT").length;
  const ask = ok(await use(deps, "onedrive.upload_shared", { file: "file.r", folder: "session.sp_dir" }));
  assert.ok(ask.asked, "the approve card first");
  assert.equal(puts(), 0, "nothing is uploaded before the Yes");
  const md = String((ask.card.data as { markdown: string }).markdown);
  assert.match(md, /^Send the file into the folder with OneDrive\?/);
  assert.match(md, /OneDrive folder: Tax/, "the card names the folder");
  const done = ok(await run.runApproved(deps, asked.at(-1)!).then(keep));
  assert.equal(done.summary, "Uploaded 1 file to OneDrive.");
  assert.equal(decodeURIComponent(new URL(calls.find((c) => c.init.method === "PUT")!.url).pathname), "/v1.0/drives/b!DRIVE-1/items/DIR9:/r.pdf:/content");
  // A file, or a value that is not a OneDrive ref, is not a folder.
  assert.match(ok(await run.runApproved(deps, { tool: "onedrive.upload_shared", input: { file: "file.r", folder: "session.a_file" } }).then(keep)).summary, /not a OneDrive or SharePoint folder/);
  assert.equal(puts(), 1);
});

test("review: no connector tool that can reach other people is a prepare tool (audit of every Microsoft tool)", () => {
  const all = ["outlook", "onedrive", "microsoft-contacts", "teams"].flatMap((p) => reg.toolsFor([p]));
  const kinds = Object.fromEntries(all.map((t) => [t.name, t.kind]));
  for (const n of ["outlook.send", "outlook.send_mail", "teams.post", "onedrive.upload_shared"]) assert.equal(kinds[n], "send", n);
  for (const [n, k] of Object.entries(kinds)) if (/send|post|shared|share/.test(n) && n !== "onedrive.shared_with_me") assert.equal(k, "send", n);
  assert.equal(kinds["onedrive.upload"], "prepare");
});

test("review: outlook.prepare_reply with an empty draft takes To from the mail's Reply-To, else its sender; the card shows To:", async () => {
  for (const [replyTo, want] of [[[{ emailAddress: { address: "billing@acme.example" } }], "billing@acme.example"], [undefined, "ravi@acme.example"]] as const) {
    const { deps, calls } = depsWith([
      graph(/\/createReply$/, { id: "REPLY1", subject: "RE: x", toRecipients: [] }, 201),
      (c) => ((c.init.method ?? "GET") === "GET" && /\/me\/messages\/MAIL1\?\$select=from,replyTo/.test(decodeURIComponent(c.url))
        ? json({ id: "MAIL1", from: { emailAddress: { name: "Ravi Kumar", address: "ravi@acme.example" } }, ...(replyTo ? { replyTo } : {}) }) : undefined),
      (c) => (c.init.method === "PATCH" ? json({ id: "REPLY1" }) : undefined),
      (c) => (c.init.method === "POST" && c.url.endsWith("/send") ? new Response(null, { status: 202 }) : undefined),
    ]);
    vault.delete("session.outlook_mail_1_reply_to");
    vault.set("session.outlook_mail_1", { label: "Mail 1", value: JSON.stringify({ k: "outlook_mail", id: "MAIL1" }) });
    vault.set("session.reply_text", { label: "Reply text", value: "Thanks." });
    const r = ok(await use(deps, "outlook.prepare_reply", { mail: "session.outlook_mail_1", text: "session.reply_text" }));
    assert.equal(r.summary, "Prepared 1 reply in Outlook. It is not sent.");
    assert.equal(vault.get("session.outlook_mail_1_reply_to")!.value, want);
    const patches = calls.filter((c) => c.init.method === "PATCH").map((c) => JSON.parse(String(c.init.body)) as Record<string, unknown>);
    assert.deepEqual(patches.at(-1), { toRecipients: [{ emailAddress: { address: want } }] }, "the draft itself gets the recipient");
    const ask = ok(await use(deps, "outlook.send", { reply: "session.outlook_mail_1_reply" }));
    assert.match(String((ask.card.data as { markdown: string }).markdown), new RegExp(`To: ${want.replace(".", "\\.")}`));
    out.pop();
  }
});

test("review: outlook.prepare_reply with no address anywhere prepares nothing and drops the draft", async () => {
  const { deps, calls } = depsWith([
    graph(/\/createReply$/, { id: "REPLY2", toRecipients: [] }, 201),
    (c) => ((c.init.method ?? "GET") === "GET" && /\$select=from,replyTo/.test(decodeURIComponent(c.url)) ? json({ id: "MAIL1" }) : undefined),
    (c) => (c.init.method === "PATCH" || c.init.method === "DELETE" ? new Response(null, { status: 204 }) : undefined),
  ]);
  vault.delete("session.outlook_mail_1_reply");
  vault.set("session.outlook_mail_1", { label: "Mail 1", value: JSON.stringify({ k: "outlook_mail", id: "MAIL1" }) });
  vault.set("session.reply_text", { label: "Reply text", value: "Thanks." });
  const r = ok(await use(deps, "outlook.prepare_reply", { mail: "session.outlook_mail_1", text: "session.reply_text" }));
  assert.match(r.summary, /no address to reply to/);
  assert.equal(vault.has("session.outlook_mail_1_reply"), false);
  assert.ok(calls.some((c) => c.init.method === "DELETE"), "the empty draft is removed");
});
