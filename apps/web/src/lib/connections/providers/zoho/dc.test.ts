// copied from vcfo-suite/src/lib/integrations/zoho/dc.test.ts (owner's own code, 2026-12-07); vitest ported to node:test.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { accountsDomain, appBaseUrl, dcFromAccountsServer, isKnownApiDomain, normalizeDc, productDomain, zohoapisDomain } from "./dc";

describe("Zoho datacenters", () => {
  it("normalises au to com.au and unknown values to com", () => {
    assert.equal(normalizeDc("au"), "com.au");
    assert.equal(normalizeDc("IN "), "in");
    assert.equal(normalizeDc("mars"), "com");
  });

  it("resolves the odd CA and CN hosts", () => {
    assert.equal(accountsDomain("ca"), "https://accounts.zohocloud.ca");
    assert.equal(zohoapisDomain("ca"), "https://www.zohoapis.ca");
    assert.equal(zohoapisDomain("cn"), "https://www.zohoapis.com.cn");
    assert.equal(productDomain("people", "in"), "https://people.zoho.in");
  });

  it("trusts only Zoho accounts servers from the callback", () => {
    assert.equal(dcFromAccountsServer("https://accounts.zoho.in"), "in");
    assert.equal(dcFromAccountsServer("https://accounts.zoho.in/"), "in");
    assert.equal(dcFromAccountsServer("https://accounts.zoho.com.au"), "com.au");
    assert.equal(dcFromAccountsServer("https://accounts.zoho.in.evil.example"), null);
    assert.equal(dcFromAccountsServer("http://accounts.zoho.in"), null);
    assert.equal(dcFromAccountsServer(""), null);
  });

  it("accepts api_domain values on Zoho API hosts only", () => {
    assert.equal(isKnownApiDomain("https://www.zohoapis.in"), true);
    assert.equal(isKnownApiDomain("https://sandbox.zohoapis.com"), true);
    assert.equal(isKnownApiDomain("https://www.zohoapis.in.attacker.io"), false);
  });

  it("builds each app base URL from the stored api_domain", () => {
    const conn = { apiDomain: "https://www.zohoapis.in/", dc: "in" };
    assert.equal(appBaseUrl("books", conn), "https://www.zohoapis.in/books/v3");
    assert.equal(appBaseUrl("invoice", conn), "https://www.zohoapis.in/invoice/v3");
    assert.equal(appBaseUrl("payroll", conn), "https://www.zohoapis.in/payroll/v1");
    assert.equal(appBaseUrl("crm", conn), "https://www.zohoapis.in/crm/v8");
    assert.equal(appBaseUrl("people", conn), "https://people.zoho.in/people/api");
  });
});
