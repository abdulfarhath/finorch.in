/**
 * D-fetchflow1: a connector READ emits real fetch events for the user's panel (start, item, field reading -> done,
 * done / error), with mocked providers (the firm-os stub fetch, no network). A send or prepare tool emits none.
 * A title that looks like personal data is masked; the AI's outcome is unchanged.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { z } from "zod";
import type { ConnectorTool, FetchEvent } from "@orchesh/shared";
import type { ConnectorDeps } from "./run-tool";
import type { ConnStore } from "./tokens";
import { json, stubFetch, type Route } from "./providers/graph-harness";

const ACCESS = "ACCESS-TOKEN-ffffffff";
const GRAPH = "https://graph.microsoft.com/v1.0";
let reg: typeof import("./index");
let run: typeof import("./run-tool");

before(async () => {
  reg = await import("./index");
  run = await import("./run-tool");
});

const graph = (path: RegExp, reply: unknown, status = 200): Route => (c) => (c.url.startsWith(GRAPH) && path.test(decodeURIComponent(c.url)) ? json(reply, status) : undefined);

function depsWith(routes: Route[], o: { extra?: { tool: ConnectorTool; provider: string; app: string }[]; token?: () => Promise<string> } = {}) {
  const events: FetchEvent[] = [];
  const kept: { id: string; tool: string }[] = [];
  const vault = new Map<string, string>();
  const deps: ConnectorDeps = {
    store: { touch: async () => undefined, setStatus: async () => undefined } as unknown as ConnStore,
    userId: "u1", sessionId: "s1", chatId: "0190a8b2-0000-7000-8000-000000000001",
    available: async () => [
      ...["outlook", "onedrive", "gmail", "google-drive"].flatMap((p) => reg.toolsFor([p]).map((tool) => ({
        tool, provider: p, app: reg.providerById(p)!.name!, apiHosts: reg.providerById(p)!.apiHosts ?? [],
      }))),
      ...(o.extra ?? []).map((x) => ({ ...x, apiHosts: [] })),
    ],
    putValue: async (name, _label, value) => { vault.set(name, value); return name; },
    putFile: async () => undefined,
    getValue: async (name) => vault.get(name) ?? null,
    createCall: async () => "call-1",
    token: o.token ?? (async () => ACCESS),
    fetch: stubFetch(...routes).fetchImpl,
    fetchFlow: { emit: (e) => events.push(e), keepRetry: (id, r) => kept.push({ id, tool: r.tool }), now: () => 42 },
  };
  return { deps, events, kept, vault };
}

const MAILS = { value: [
  { id: "AAMkMAIL1", subject: "GST notice March", from: { emailAddress: { address: "a@x.example" } } },
  { id: "AAMkMAIL2", subject: "PAN ABCDE1234F", from: { emailAddress: { address: "b@x.example" } } },
] };

test("outlook.list_unread: start, one item per mail (a personal-looking subject masked), a field per value, done", async () => {
  const { deps, events, kept } = depsWith([graph(/\/me\/mailFolders\/inbox\/messages/, MAILS)]);
  const r = await run.useConnector(deps, { tool: "outlook.list_unread", input: { max: 2 } });
  assert.ok(r.ok);
  const types = events.map((e) => e.type);
  assert.equal(types[0], "start");
  assert.equal(types.at(-1), "done");
  const start = events[0] as Extract<FetchEvent, { type: "start" }>;
  assert.equal(start.source, "outlook");
  assert.equal(start.app, "Outlook");
  assert.equal(start.chatId, deps.chatId);
  assert.ok(events.every((e) => e.id === start.id));
  const items = events.filter((e): e is Extract<FetchEvent, { type: "item" }> => e.type === "item");
  assert.deepEqual(items.map((i) => [i.unit, i.title]), [["mail", "GST notice March"], ["mail", "Mail 2"]]);
  const fields = events.filter((e): e is Extract<FetchEvent, { type: "field" }> => e.type === "field");
  assert.deepEqual(fields.map((f) => [f.key, f.state]), [
    ["session.outlook_mail_1", "reading"], ["session.outlook_mail_1", "done"], ["session.outlook_mail_2", "reading"], ["session.outlook_mail_2", "done"],
  ]);
  assert.equal(fields[0]!.label, "Unread mail 1 (Outlook)");
  assert.deepEqual(kept, [{ id: start.id, tool: "outlook.list_unread" }]);
  // the item comes before its value is saved (Fetch, then Read)
  assert.ok(types.indexOf("item") < types.indexOf("field"));
  // the AI's view is the same as without the panel: no subject in the summary
  assert.doesNotMatch(JSON.stringify(r), /GST notice|ABCDE1234F/);
});

test("onedrive: an item on a SharePoint team site moves the line to SharePoint", async () => {
  const HIT = {
    hitId: "ITEM1", resource: { id: "ITEM1", name: "Fees FY26.pdf", size: 10, file: { mimeType: "application/pdf" }, webUrl: "https://sbc.sharepoint.com/sites/Tax/Shared%20Documents/Fees%20FY26.pdf", parentReference: { driveId: "b!DRIVE-1" } },
  };
  const { deps, events } = depsWith([(c) => (c.url === `${GRAPH}/search/query` ? json({ value: [{ hitsContainers: [{ hits: [HIT], total: 1 }] }] }) : undefined)]);
  assert.ok((await run.useConnector(deps, { tool: "onedrive.search_all", input: { query: "fees" } })).ok);
  assert.deepEqual(events.map((e) => e.type).slice(0, 3), ["start", "source", "item"]);
  assert.deepEqual(events[1], { type: "source", id: events[0]!.id, source: "sharepoint" });
  assert.deepEqual(events[2], { type: "item", id: events[0]!.id, unit: "file", title: "Fees FY26.pdf" });
});

test("onedrive: a file in the user's own OneDrive stays on the OneDrive line", async () => {
  const HIT = { hitId: "ITEM2", resource: { id: "ITEM2", name: "a.pdf", file: { mimeType: "application/pdf" }, webUrl: "https://sbc-my.sharepoint.com/personal/x/Documents/a.pdf" } };
  const { deps, events } = depsWith([(c) => (c.url === `${GRAPH}/search/query` ? json({ value: [{ hitsContainers: [{ hits: [HIT], total: 1 }] }] }) : undefined)]);
  assert.ok((await run.useConnector(deps, { tool: "onedrive.search_all", input: { query: "a" } })).ok);
  assert.ok(!events.some((e) => e.type === "source"));
});

test("a link that ended (401 twice) is an error 'connect' with a retry; a server error is 'failed'", async () => {
  const { deps, events } = depsWith([(c) => (c.url.startsWith(GRAPH) ? json({ error: "no" }, 401) : undefined)]);
  const r = await run.useConnector(deps, { tool: "outlook.list_unread", input: { max: 2 } });
  assert.equal(r.ok, false);
  assert.deepEqual(events.map((e) => e.type), ["start", "error"]);
  assert.deepEqual({ ...events[1], id: "" }, { type: "error", id: "", why: "connect", retry: true, at: 42 });

  const b = depsWith([(c) => (c.url.startsWith(GRAPH) ? json({ error: "busy" }, 500) : undefined)]);
  assert.equal((await run.useConnector(b.deps, { tool: "outlook.list_unread", input: { max: 2 } })).ok, false);
  assert.equal((b.events.at(-1) as Extract<FetchEvent, { type: "error" }>).why, "failed");
});

test("a retry names the failed fetch it replaces", async () => {
  const { deps, events } = depsWith([graph(/\/me\/mailFolders\/inbox\/messages/, MAILS)]);
  deps.fetchFlow = { ...deps.fetchFlow!, retryOf: "f_oldoldold" };
  assert.ok((await run.useConnector(deps, { tool: "outlook.list_unread", input: { max: 2 } })).ok);
  assert.equal((events[0] as Extract<FetchEvent, { type: "start" }>).retryOf, "f_oldoldold");
});

test("another app's read with no items: its values are the fields; a send or prepare tool emits nothing", async () => {
  const other: ConnectorTool<Record<string, never>> = {
    name: "zoho-books.list_invoices", description: "x", kind: "read", input: z.strictObject({}),
    async run(ctx) { await ctx.putValue("zb_invoices", "Invoices (Zoho Books)", "[1,2]"); return { stored: [], summary: "Read invoices." }; },
  };
  const send: ConnectorTool<Record<string, never>> = {
    name: "zoho-books.send_note", description: "x", kind: "send", input: z.strictObject({}),
    async run() { return { stored: [], summary: "Sent." }; },
  };
  const prep: ConnectorTool<Record<string, never>> = {
    name: "zoho-books.prepare_note", description: "x", kind: "prepare", input: z.strictObject({}),
    async run(ctx) { await ctx.putValue("zb_note", "Note", "hi"); return { stored: [], summary: "Prepared." }; },
  };
  const { deps, events } = depsWith([], { extra: [other, send, prep].map((tool) => ({ tool: tool as ConnectorTool, provider: "zoho-books", app: "Zoho Books" })) });
  assert.ok((await run.useConnector(deps, { tool: "zoho-books.list_invoices", input: {} })).ok);
  assert.deepEqual(events.map((e) => e.type), ["start", "field", "field", "done"]);
  assert.equal((events[0] as Extract<FetchEvent, { type: "start" }>).source, "other");
  assert.equal((events[0] as Extract<FetchEvent, { type: "start" }>).app, "Zoho Books");
  events.length = 0;
  assert.ok((await run.useConnector(deps, { tool: "zoho-books.prepare_note", input: {} })).ok);
  assert.equal(events.length, 0, "prepare: no fetch");
  assert.ok((await run.runApproved(deps, { tool: "zoho-books.send_note", input: {} })).ok);
  assert.equal(events.length, 0, "send: no fetch");
});

test("a panel that throws never stops the read", async () => {
  const { deps } = depsWith([graph(/\/me\/mailFolders\/inbox\/messages/, MAILS)]);
  deps.fetchFlow = { emit: () => { throw new Error("boom"); } };
  assert.ok((await run.useConnector(deps, { tool: "outlook.list_unread", input: { max: 2 } })).ok);
});
