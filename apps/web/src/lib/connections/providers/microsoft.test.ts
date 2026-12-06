/**
 * D-162: the Outlook and OneDrive connectors. No network: the Microsoft token endpoint and Graph are a fake `fetch`
 * (by method and path), and the OneDrive download link is a stubbed global fetch. Checks: the OAuth URLs and scopes,
 * the account label, the refresh asks for the scopes again, every tool's Graph calls, the vault / file store gets the
 * values, and the brain and the cards get names and counts only (no subject, address, text, id or token).
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import type { ConnectionRow } from "@orchesh/db";
import type { ConnectionStatus, TokenSet } from "@orchesh/shared";
import type { ConnectorDeps } from "../run-tool";
import type { ConnStore } from "../tokens";

process.env.KEY_PROVIDER = "local";
process.env.LOCAL_MASTER_KEY = randomBytes(32).toString("base64");
const env = { MS_CLIENT_ID: "ms-client-id", MS_CLIENT_SECRET: "ms-client-secret-zz" };
const APP_URL = "http://localhost:3999";
const TOKEN = `AT-${randomBytes(8).toString("hex")}`;

// Things that must never reach the brain or a card.
const MAIL_ID = "AAMkAGI2THVSAAA=";
const MAIL = {
  id: MAIL_ID, subject: "Notice for Acme Traders Pvt", from: { emailAddress: { name: "Ravi Kumar", address: "ravi@acme.example" } },
  receivedDateTime: "2026-12-05T10:00:00Z", bodyPreview: "Please find the reply to notice", hasAttachments: true,
};
const MAIL2 = { ...MAIL, id: "AAMkAGI2THVSAAB=", subject: "Invoice 4471 overdue", bodyPreview: "Amount due 11800" };
const BODY = "Dear sir, the GSTIN 29ABCDE1234F1Z5 has dues of 11800.";
const REPLY_TEXT = "We will pay Zenith Mills by Friday.";
const REPLY_ID = "AAMkReplyREPLYID=";
const ITEMS = [
  { id: "01FILEAAAA", name: "Ledger Acme.xlsx", size: 2048, file: { mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }, lastModifiedDateTime: "2026-12-01T00:00:00Z" },
  { id: "01DIRBBBBB", name: "Clients", folder: { childCount: 3 }, lastModifiedDateTime: "2026-12-01T00:00:00Z" },
  { id: "01PDFCCCCC", name: "notice.pdf", size: 9, file: { mimeType: "application/pdf" } },
];
const SECRETS = ["Acme Traders", "Ravi", "ravi@acme.example", "Invoice 4471", "11800", "Zenith", "GSTIN", MAIL_ID, REPLY_ID, "01FILEAAAA", "01DIRBBBBB", TOKEN];

type Call = { method: string; url: URL; headers: Headers; body: string | Buffer | undefined };
const calls: Call[] = [];
const ok = (j: unknown, status = 200) => new Response(JSON.stringify(j), { status, headers: { "content-type": "application/json" } });

/** The fake Graph (only https://graph.microsoft.com, with the token). */
const graphFetch: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const headers = new Headers(init?.headers);
  const method = init?.method ?? "GET";
  const body = init?.body instanceof Uint8Array ? Buffer.from(init.body) : (init?.body as string | undefined);
  // D-162: a pre-signed download link (ctx.fetchNoToken) goes to the test's stubbed global fetch, with no token.
  if (url.host !== "graph.microsoft.com") {
    assert.equal(headers.get("authorization"), null, "no token outside Graph");
    return globalThis.fetch(input, init);
  }
  calls.push({ method, url, headers, body });
  if (headers.get("authorization") !== `Bearer ${TOKEN}`) return ok({ error: "no token" }, 401);
  const p = decodeURIComponent(url.pathname);
  if (method === "GET" && p === "/v1.0/me/mailFolders/inbox/messages") return ok({ value: [MAIL, MAIL2].slice(0, Number(url.searchParams.get("$top"))) });
  if (method === "GET" && p === `/v1.0/me/messages/${MAIL_ID}`) return ok({ ...MAIL, toRecipients: [{ emailAddress: { address: "ca@firm.example" } }], body: { contentType: "text", content: BODY } });
  if (method === "POST" && p === `/v1.0/me/messages/${MAIL_ID}/createReply`) return ok({ id: REPLY_ID, subject: "RE: Notice", toRecipients: [MAIL.from] }, 201);
  if (method === "PATCH" && p === `/v1.0/me/messages/${REPLY_ID}`) return ok({ id: REPLY_ID });
  if (method === "POST" && p === `/v1.0/me/messages/${REPLY_ID}/send`) return new Response(null, { status: 202 });
  if (method === "GET" && p === "/v1.0/me/drive/root/children") return ok({ value: ITEMS });
  if (method === "GET" && p === "/v1.0/me/drive/root/search(q='gst ''notice''')") return ok({ value: [ITEMS[2]] });
  if (method === "GET" && p === "/v1.0/me/drive/items/01DIRBBBBB/children") return ok({ value: [ITEMS[0]] });
  if (method === "GET" && p === "/v1.0/me/drive/items/01PDFCCCCC") return ok({ ...ITEMS[2], "@microsoft.graph.downloadUrl": "https://acme-my.sharepoint.com/download.aspx?tempauth=xyz" });
  if (method === "GET" && p === "/v1.0/me/drive/items/01DIRBBBBB") return ok(ITEMS[1]);
  if (method === "GET" && p === "/v1.0/me/drive/items/01FILEAAAA") return ok({ ...ITEMS[0], size: 11 * 1024 * 1024, "@microsoft.graph.downloadUrl": "https://acme-my.sharepoint.com/big" });
  if (method === "PUT" && p.startsWith("/v1.0/me/drive/")) return ok({ id: "01NEWDDDDD", name: "report.pdf", size: 9, file: { mimeType: "application/pdf" } }, 201);
  if (method === "GET" && p === "/v1.0/me/drive/items/01FILEAAAA/workbook/worksheets/GST Data/range(address='A1:C3')") {
    return ok({ values: [["party", "amount", "note"], ["Acme Traders Pvt", 11800, "paid, late"], ["Zenith Mills", 5900, 'said "ok"']] });
  }
  return ok({ error: "not found" }, 404);
};

// The fake chat: vault, files, approve calls.
const vault = new Map<string, { label: string; value: string }>();
const files = new Map<string, { fileName: string; mime: string; bytes: Buffer }>();
const asked: { tool: string; input: unknown }[] = [];
const out: string[] = [];
const keep = <T>(x: T): T => { out.push(JSON.stringify(x)); return x; };

let reg: typeof import("../index");
let deps: ConnectorDeps;
let run: typeof import("../run-tool");

before(async () => {
  reg = await import("../index");
  run = await import("../run-tool");
  const { createHash } = await import("node:crypto");
  deps = {
    store: { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore,
    userId: "u1", sessionId: "s1", chatId: "c1",
    available: async () => ["outlook", "onedrive"].flatMap((p) => reg.toolsFor([p]).map((tool) => ({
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
    token: async () => TOKEN,
    fetch: graphFetch,
    env,
  };
});

const origFetch = globalThis.fetch;
after(() => { globalThis.fetch = origFetch; });

const use = (tool: string, input: unknown) => run.useConnector(deps, { tool, input }).then(keep);

test("D-162: Outlook and OneDrive: one Entra app, tenant common, PKCE, the right scopes; not set up without env", async () => {
  const { startAuth } = await import("../oauth");
  for (const [id, scope] of [
    ["outlook", "openid email offline_access User.Read Mail.ReadWrite Mail.Send Calendars.Read"],
    ["onedrive", "openid email offline_access User.Read Files.ReadWrite.All"],
  ] as const) {
    const p = reg.providerById(id)!;
    assert.ok(p, `${id} is registered`);
    assert.equal(reg.providerReady(id, env), true);
    assert.equal(reg.providerReady(id, {}), false, "no env: not set up");
    assert.equal(reg.providerReady(id, { MS_CLIENT_ID: "x" }), false, "the secret is needed too");
    const s = startAuth(p, { userId: "u1", appUrl: APP_URL, secret: "app-secret", env });
    assert.ok(s.ok);
    const u = new URL(s.location);
    assert.equal(u.origin + u.pathname, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    assert.equal(u.searchParams.get("scope"), scope);
    assert.equal(u.searchParams.get("client_id"), "ms-client-id");
    assert.equal(u.searchParams.get("redirect_uri"), `${APP_URL}/api/connect/${id}/callback`);
    assert.equal(u.searchParams.get("code_challenge_method"), "S256");
    assert.equal(u.searchParams.get("prompt"), "select_account");
    assert.ok(!s.location.includes(env.MS_CLIENT_SECRET));
    assert.equal(p.tokenUrl, "https://login.microsoftonline.com/common/oauth2/v2.0/token");
    assert.deepEqual(p.apiHosts, ["graph.microsoft.com"]);
  }
  assert.deepEqual(reg.toolsFor(["outlook"]).map((t) => [t.name, t.kind]), [
    ["outlook.list_unread", "read"], ["outlook.read", "read"], ["outlook.prepare_reply", "prepare"], ["outlook.send", "send"],
    ["outlook.search", "read"], ["outlook.save_attachments", "read"], ["outlook.calendar", "read"], ["outlook.prepare_mail", "prepare"],
    ["outlook.send_mail", "send"],
  ]);
  assert.deepEqual(reg.toolsFor(["onedrive"]).map((t) => [t.name, t.kind]), [
    ["onedrive.list", "read"], ["onedrive.download", "read"], ["onedrive.upload", "prepare"], ["onedrive.upload_shared", "send"], ["onedrive.excel_read_range", "read"],
    ["onedrive.search_all", "read"], ["onedrive.shared_with_me", "read"], ["onedrive.open_link", "read"],
  ]);
});

test("D-162: the callback trades the code with the verifier; the account label comes from the id_token", async () => {
  const { finishAuth, startAuth } = await import("../oauth");
  const { msAccountLabel } = await import("./microsoft");
  const p = reg.providerById("outlook")!;
  const s = startAuth(p, { userId: "u1", appUrl: APP_URL, secret: "app-secret", env });
  assert.ok(s.ok);
  const state = new URL(s.location).searchParams.get("state")!;
  const idToken = ["e30", Buffer.from(JSON.stringify({ preferred_username: "ca@firm.example", name: "CA" })).toString("base64url"), "sig"].join(".");
  let sent: URLSearchParams | null = null;
  const tokenFetch: typeof fetch = async (url, init) => {
    assert.equal(String(url), "https://login.microsoftonline.com/common/oauth2/v2.0/token");
    sent = new URLSearchParams(String(init?.body));
    return ok({ access_token: TOKEN, refresh_token: "RT-1", expires_in: 3600, token_type: "Bearer", scope: "Mail.ReadWrite Mail.Send User.Read", id_token: idToken });
  };
  const f = await finishAuth(p, { userId: "u1", appUrl: APP_URL, secret: "app-secret", env, query: new URLSearchParams({ code: "C0DE", state }), cookie: s.cookie.value, fetch: tokenFetch });
  assert.ok(f.ok);
  assert.equal(f.accountLabel, "ca@firm.example");
  assert.deepEqual(f.scopes, ["Mail.ReadWrite", "Mail.Send", "User.Read"]);
  assert.equal(sent!.get("code_verifier"), s.cookie.value.split(".")[1]);
  assert.equal(sent!.get("client_secret"), env.MS_CLIENT_SECRET);
  assert.equal(msAccountLabel({ id_token: "bad" }), null);
  assert.equal(msAccountLabel({}), null);
  assert.equal(msAccountLabel({ id_token: `e30.${Buffer.from("{").toString("base64url")}.x` }), null);
});

test("D-162: a refresh sends the scopes again (Microsoft wants them) and keeps the refresh token", async () => {
  const db = await import("@orchesh/db");
  const { accessTokenIn } = await import("../tokens");
  const rows = new Map<string, ConnectionRow>();
  const id = "0190a000-0000-7000-8000-000000000001";
  rows.set("onedrive", {
    id, provider: "onedrive", status: "connected", scopes: [], accountLabel: null, config: null, lastUsedAt: null,
    tokenCiphertext: await db.sealTokens(id, { access_token: "OLD", refresh_token: "RT-1", expires_at: Date.now() - 1000 }),
  });
  const s = {
    get: async (p: string) => rows.get(p) ?? null,
    replaceTokens: async (r: { id: string }, t: TokenSet) => { rows.get("onedrive")!.tokenCiphertext = await db.sealTokens(r.id, t); },
    setStatus: async (p: string, st: ConnectionStatus) => { rows.get(p)!.status = st; },
  };
  const store = { ...s, locked: <T>(_p: string, fn: (x: typeof s) => Promise<T>) => fn(s) } as unknown as ConnStore;
  let sent: URLSearchParams | null = null;
  const t = await accessTokenIn(store, "onedrive", { env, fetch: (async (_u: unknown, init?: RequestInit) => {
    sent = new URLSearchParams(String(init?.body));
    return ok({ access_token: "NEW", expires_in: 3600 });
  }) as typeof fetch });
  assert.equal(t, "NEW");
  assert.equal(sent!.get("grant_type"), "refresh_token");
  assert.equal(sent!.get("scope"), "openid email offline_access User.Read Files.ReadWrite.All");
  assert.equal(sent!.get("refresh_token"), "RT-1");
  assert.equal((await db.openTokens(rows.get("onedrive")!)).refresh_token, "RT-1");
});

test("D-162: Outlook: list unread, read one, prepare a reply, send it only after Yes; the brain sees names only", async () => {
  calls.length = 0;
  const list = await use("outlook.list_unread", { max: 3 });
  assert.ok(list.ok);
  assert.deepEqual(list.stored.map((s) => s.name), ["session.outlook_mail_1", "session.outlook_mail_2"]);
  assert.equal(list.stored[0]!.label, "Unread mail 1 (Outlook)");
  assert.equal(list.summary, "Read 2 unread mails.");
  const q = calls[0]!.url.searchParams;
  assert.match(q.get("$filter")!, /isRead eq false/);
  assert.equal(q.get("$top"), "3");
  assert.equal(JSON.parse(vault.get("session.outlook_mail_1")!.value).id, MAIL_ID, "the Graph id is in the vault");
  assert.equal(JSON.parse(vault.get("session.outlook_mail_2")!.value).subject, "Invoice 4471 overdue");
  assert.equal((await use("outlook.list_unread", { max: 21 })).ok, false, "max is at most 20");
  assert.equal((await use("outlook.list_unread", {})).ok, true, "max has a default");

  const read = await use("outlook.read", { mail: "session.outlook_mail_1" });
  assert.ok(read.ok);
  assert.deepEqual(read.stored.map((s) => s.name), ["session.outlook_mail_1_text"]);
  assert.equal(calls.at(-1)!.headers.get("prefer"), 'outlook.body-content-type="text"');
  assert.match(vault.get("session.outlook_mail_1_text")!.value, /GSTIN 29ABCDE1234F1Z5/);
  assert.match(vault.get("session.outlook_mail_1_text")!.value, /^From: Ravi Kumar <ravi@acme\.example>/);

  // A value instead of a name, or a ref of the wrong kind: refused, no Graph call.
  assert.equal((await use("outlook.read", { mail: "ravi@acme.example" })).ok, false);
  const n = calls.length;
  vault.set("session.onedrive_9", { label: "x", value: JSON.stringify({ k: "onedrive_item", id: "01X" }) });
  const wrong = await use("outlook.read", { mail: "session.onedrive_9" });
  assert.ok(wrong.ok);
  assert.match(wrong.summary, /not an Outlook mail/);
  assert.equal(calls.length, n);

  vault.set("session.reply_text", { label: "Reply text", value: REPLY_TEXT });
  const prep = await use("outlook.prepare_reply", { mail: "session.outlook_mail_1", text: "session.reply_text" });
  assert.ok(prep.ok, "prepare runs without the approve card (nothing leaves the mailbox)");
  assert.deepEqual(prep.stored.map((s) => s.name), ["session.outlook_mail_1_reply", "session.outlook_mail_1_reply_to"]);
  assert.equal(prep.summary, "Prepared 1 reply in Outlook. It is not sent.");
  const [create, patch] = calls.slice(-2);
  assert.equal(create!.method, "POST");
  assert.match(create!.url.pathname, /createReply$/);
  assert.equal(patch!.method, "PATCH");
  assert.deepEqual(JSON.parse(String(patch!.body)), { body: { contentType: "Text", content: REPLY_TEXT } });
  assert.ok(!calls.some((c) => c.url.pathname.endsWith("/send")), "nothing sent yet");
  assert.equal(vault.get("session.outlook_mail_1_reply_to")!.value, "ravi@acme.example");

  const ask = await use("outlook.send", { reply: "session.outlook_mail_1_reply" });
  assert.ok(ask.ok);
  assert.equal(ask.asked, "call-1", "a send posts the approve card first (D-cc2)");
  const card = (ask.card.data as { markdown: string }).markdown;
  assert.match(card, /^Send the prepared reply with Outlook\?/);
  assert.match(card, /It sends: Prepared reply to outlook mail 1\./);
  assert.match(card, /To: ravi@acme\.example/, "the user's card shows the address (read from the vault)");
  assert.ok(!calls.some((c) => c.url.pathname.endsWith("/send")), "still nothing sent before Yes");
  out.pop(); // the user's card may hold the address; it is not a brain text

  const sent = keep(await run.runApproved(deps, asked.at(-1)!));
  assert.ok(sent.ok);
  assert.equal(sent.summary, "Sent 1 mail.");
  assert.equal(calls.at(-1)!.method, "POST");
  assert.equal(decodeURIComponent(calls.at(-1)!.url.pathname), `/v1.0/me/messages/${REPLY_ID}/send`);
  const notReply = keep(await run.runApproved(deps, { tool: "outlook.send", input: { reply: "session.outlook_mail_1" } }));
  assert.ok(notReply.ok);
  assert.match(notReply.summary, /not a prepared Outlook reply/, "a mail ref is not a prepared reply: nothing is sent");
});

test("D-162: OneDrive: list, search, folder, download (no token to the file host), upload, Excel range as CSV", async () => {
  calls.length = 0;
  const list = await use("onedrive.list", {});
  assert.ok(list.ok);
  assert.deepEqual(list.stored, [
    { name: "session.onedrive_1", label: "OneDrive: Ledger Acme.xlsx" },
    { name: "session.onedrive_2", label: "OneDrive folder: Clients" },
    { name: "session.onedrive_3", label: "OneDrive: notice.pdf" },
  ], "labels are file names (the AI may see file names, never the content)");
  assert.equal(list.summary, "Found 3 items in OneDrive.");
  assert.equal(calls.at(-1)!.url.searchParams.get("$top"), "20");
  assert.equal((await use("onedrive.list", { max: 51 })).ok, false);
  const search = await use("onedrive.list", { query: "gst 'notice'" });
  assert.ok(search.ok);
  assert.equal(search.summary, "Found 1 item in OneDrive.");
  const relist = await use("onedrive.list", {});
  assert.ok(relist.ok);
  const inDir = await use("onedrive.list", { folder: "session.onedrive_2" });
  assert.ok(inDir.ok);
  assert.equal(inDir.summary, "Found 1 item in OneDrive.");
  await use("onedrive.list", {}); // onedrive_1..3 as at first
  const notDir = await use("onedrive.list", { folder: "session.onedrive_1" });
  assert.ok(notDir.ok);
  assert.match(notDir.summary, /not a OneDrive folder/);

  // Download: the pre-signed link gets no token.
  const seen: { url: string; auth: string | null }[] = [];
  globalThis.fetch = (async (u: unknown, init?: RequestInit) => {
    seen.push({ url: String(u), auth: new Headers(init?.headers).get("authorization") });
    return new Response(Buffer.from("%PDF-1.7 notice"), { status: 200, headers: { "content-length": "15" } });
  }) as typeof fetch;
  const dl = await use("onedrive.download", { item: "session.onedrive_3" });
  assert.ok(dl.ok);
  assert.deepEqual(dl.stored, [{ name: "file.onedrive_3", label: "notice.pdf" }]);
  assert.equal(dl.summary, "Downloaded 1 file from OneDrive.");
  assert.equal(files.get("file.onedrive_3")!.mime, "application/pdf");
  assert.deepEqual(seen, [{ url: "https://acme-my.sharepoint.com/download.aspx?tempauth=xyz", auth: null }]);
  const dir = await use("onedrive.download", { item: "session.onedrive_2" });
  assert.ok(dir.ok);
  assert.match(dir.summary, /folder, not a file/);
  const big = await use("onedrive.download", { item: "session.onedrive_1" });
  assert.ok(big.ok);
  assert.match(big.summary, /larger than 10 MB/);
  assert.equal(seen.length, 1, "a folder or a large file is not fetched");
  globalThis.fetch = (async () => new Response(Buffer.from("<html><script>x</script></html>"))) as unknown as typeof fetch;
  const html = await use("onedrive.download", { item: "session.onedrive_3" });
  assert.ok(html.ok);
  assert.match(html.summary, /did not keep the file/, "a refused type is said in plain words");
  globalThis.fetch = origFetch;
  const { downloadUrlOk } = await import("./onedrive");
  assert.equal(downloadUrlOk("https://x.files.1drv.com/y"), true);
  assert.equal(downloadUrlOk("http://acme-my.sharepoint.com/y"), false);
  assert.equal(downloadUrlOk("https://evil.example/sharepoint.com"), false);
  assert.equal(downloadUrlOk("https://sharepoint.com.evil.example/"), false);

  // Upload: a session file to the user's own OneDrive (prepare: no approve card).
  files.set("file.report", { fileName: "report?.pdf", mime: "application/pdf", bytes: Buffer.from("%PDF-1.7 r") });
  const up = await use("onedrive.upload", { file: "file.report" });
  assert.ok(up.ok);
  assert.equal(up.summary, "Uploaded 1 file to OneDrive.");
  const put = calls.at(-1)!;
  assert.equal(put.method, "PUT");
  assert.equal(decodeURIComponent(put.url.pathname), "/v1.0/me/drive/root:/report_.pdf:/content");
  assert.equal(put.url.searchParams.get("@microsoft.graph.conflictBehavior"), "rename", "a file of the same name is kept");
  assert.equal(put.headers.get("content-type"), "application/pdf");
  assert.equal(String(put.body), "%PDF-1.7 r");
  assert.deepEqual(up.stored.map((s) => s.name), ["session.onedrive_upload"]);
  const n = calls.length;
  files.set("file.huge", { fileName: "huge.pdf", mime: "application/pdf", bytes: Buffer.alloc(4 * 1024 * 1024 + 1) });
  const huge = await use("onedrive.upload", { file: "file.huge" });
  assert.ok(huge.ok);
  assert.match(huge.summary, /larger than 4 MB/);
  assert.match((await use("onedrive.upload", { file: "file.none" }) as { summary: string }).summary, /no such file/);
  assert.equal(calls.length, n, "nothing uploaded");
  assert.equal((await use("onedrive.upload", { file: "session.x" })).ok, false, "a file name, not a value name");
  assert.equal((await use("onedrive.upload", { file: "file.report", folder: "session.onedrive_2" })).ok, false, "a folder needs onedrive.upload_shared (a Yes)");

  // Excel range -> CSV session file.
  const xl = await use("onedrive.excel_read_range", { workbook: "session.onedrive_1", sheet: "GST Data", range: "a1:c3" });
  assert.ok(xl.ok);
  assert.equal(xl.summary, "Read 3 rows and 3 columns from Excel.");
  assert.deepEqual(xl.stored.map((s) => s.name), ["file.onedrive_1_range"]);
  const csv = files.get("file.onedrive_1_range")!;
  assert.equal(csv.mime, "text/csv");
  assert.equal(csv.bytes.toString("utf8"), 'party,amount,note\r\nAcme Traders Pvt,11800,"paid, late"\r\nZenith Mills,5900,"said ""ok"""\r\n');
  for (const bad of [{ sheet: "a/b", range: "A1" }, { sheet: "S", range: "A1;DROP" }, { sheet: "x".repeat(32), range: "A1" }]) {
    assert.equal((await use("onedrive.excel_read_range", { workbook: "session.onedrive_1", ...bad })).ok, false, JSON.stringify(bad));
  }
  const dirXl = await use("onedrive.excel_read_range", { workbook: "session.onedrive_2", sheet: "S", range: "A1" });
  assert.ok(dirXl.ok);
  assert.match(dirXl.summary, /not a OneDrive file/);
});

test("D-162: a Graph error is a plain note; an expired link says connect again", async () => {
  const saved = deps.fetch;
  deps.fetch = (async () => ok({ error: "boom" }, 500)) as typeof fetch;
  const r = await use("outlook.list_unread", {});
  assert.deepEqual(r, { ok: false, note: "(That app did not answer. Try again later.)" });
  deps.fetch = (async () => ok({ error: "gone" }, 401)) as typeof fetch;
  const e = await use("onedrive.list", {});
  assert.equal(e.ok, false);
  assert.match((e as { note: string }).note, /OneDrive: the link ended: connect again/);
  deps.fetch = saved;
});

test("D-162: no subject, address, mail text, amount, Graph id or token in anything the brain or a card got", () => {
  const all = out.join("\n");
  assert.ok(out.length > 20);
  for (const s of SECRETS) assert.ok(!all.includes(s), `"${s}" leaked`);
});

test("D-162: screen words of the tools have no banned word (no \"draft\": a prepared reply)", () => {
  const banned = /\b(draft|drafts|session|sessions|skill|skills|commander|officer|soldier|orchesh|gate|gates|mission)\b/i;
  const texts = out.flatMap((o) => {
    const j = JSON.parse(o) as { summary?: string; note?: string; stored?: { label: string }[] };
    return [j.summary ?? "", j.note ?? "", ...(j.stored ?? []).map((s) => s.label)];
  });
  assert.deepEqual(texts.filter((t) => banned.test(t)), []);
});
