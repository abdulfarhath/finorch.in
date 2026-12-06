/** C1 (D-conn1): the connector interface helpers: ids, token sets, value-blind summaries. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { blindSummary, inputValueNames, PROVIDER_RE, providerOfTool, sessionNameOf, TOOL_NAME_RE, tokenSetOf, zTokenAnswer } from "./connections.ts";

test("provider ids: catalog ids and mcp:<host>", () => {
  for (const ok of ["gmail", "demo", "zoho-books", "mcp:tools.example.com", "mcp:localhost:8443"]) assert.ok(PROVIDER_RE.test(ok), ok);
  for (const bad of ["G", "gmail!", "mcp:", "mcp:a b", "https://x"]) assert.ok(!PROVIDER_RE.test(bad), bad);
});

test("tool names name their provider", () => {
  assert.equal(providerOfTool("demo.list_invoices"), "demo");
  assert.equal(providerOfTool("gmail.send"), "gmail");
  assert.equal(providerOfTool("mcp.example.com.search"), null, "MCP tools are resolved by the MCP connector");
  assert.equal(providerOfTool("nodot"), null);
  assert.ok(TOOL_NAME_RE.test("mcp.example.com.search"));
});

test("token answers become a sealed set; a refresh keeps the old refresh token", () => {
  const a = zTokenAnswer.parse({ access_token: "A1", refresh_token: "R1", expires_in: "3600", id_token: "x" });
  assert.deepEqual(tokenSetOf(a, 1000), { access_token: "A1", refresh_token: "R1", expires_at: 1000 + 3_600_000 });
  const b = zTokenAnswer.parse({ access_token: "A2", expires_in: 60 });
  assert.deepEqual(tokenSetOf(b, 0, { access_token: "A1", refresh_token: "R1" }), { access_token: "A2", refresh_token: "R1", expires_at: 60_000 });
  assert.equal(zTokenAnswer.safeParse({ error: "invalid_grant" }).success, false);
  // D-rev13: a refresh answer without expires_in keeps the old end (never "no end").
  const c = zTokenAnswer.parse({ access_token: "A3" });
  assert.deepEqual(tokenSetOf(c, 99, { access_token: "A2", refresh_token: "R1", expires_at: 60_000 }), { access_token: "A3", refresh_token: "R1", expires_at: 60_000 });
  assert.deepEqual(tokenSetOf(c, 99), { access_token: "A3" }, "a first answer without expires_in has no end");
});

test("D-rev13: the value names in a tool input (for the approve card's labels and the value check)", () => {
  assert.deepEqual(inputValueNames({ note: "session.pan", to: "session.client_email", files: ["file.gstr1", "session.pan"], n: 3, x: "plain words" }),
    ["session.pan", "session.client_email", "file.gstr1"]);
  assert.deepEqual(inputValueNames({}), []);
  assert.deepEqual(inputValueNames("ABCDE1234F"), [], "a value is not a name");
});

test("value names and blind summaries", () => {
  assert.equal(sessionNameOf("invoices"), "session.invoices");
  assert.equal(sessionNameOf("session.mail_1"), "session.mail_1");
  assert.equal(sessionNameOf("Bad Name"), null);
  assert.equal(blindSummary("[1,2,3]"), "7 characters, 3 items");
  assert.equal(blindSummary("one\ntwo"), "7 characters, 2 items");
  assert.ok(!blindSummary("secret text ABCDE1234F").includes("ABCDE"));
});
