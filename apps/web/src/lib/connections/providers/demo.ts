/**
 * C1 (D-conn1): the test connector "demo". Registered only when NODE_ENV=test or ORCHESH_DEMO_CONNECTOR=1. It talks
 * to a local fake OAuth + API server (tests start one; base URL ORCHESH_DEMO_CONNECTOR_URL, default
 * http://127.0.0.1:4011). It shows the shape every connector follows: a provider, a "read" tool that stores what it
 * reads in the vault and returns a value-blind summary, and a "send" tool that runs only after the user's Yes.
 */
import { blindSummary, type ConnectorTool } from "@orchesh/shared";
import { z } from "zod";
import { registerProvider, registerTools } from "../registry";

const on = process.env.NODE_ENV === "test" || process.env.ORCHESH_DEMO_CONNECTOR === "1";
const base = (process.env.ORCHESH_DEMO_CONNECTOR_URL || "http://127.0.0.1:4011").replace(/\/+$/, "");

if (on) {
  registerProvider({
    id: "demo",
    name: "Demo",
    authorizeUrl: `${base}/oauth/authorize`,
    tokenUrl: `${base}/oauth/token`,
    revokeUrl: `${base}/oauth/revoke`,
    scopes: ["invoices.read", "notes.send"],
    clientIdEnv: "DEMO_CONNECTOR_CLIENT_ID",
    clientSecretEnv: "DEMO_CONNECTOR_CLIENT_SECRET",
    pkce: true,
    apiHosts: [new URL(base).host],
    accountLabel: (j) => {
      const a = (j as { account?: unknown }).account;
      return typeof a === "string" ? a : null;
    },
  });

  const listInvoices: ConnectorTool<Record<string, never>> = {
    name: "demo.list_invoices",
    description: "Read the invoice list from Demo. Saves it as a value.",
    kind: "read",
    input: z.strictObject({}),
    async run(ctx) {
      const r = await ctx.authFetch(`${base}/api/invoices`);
      if (!r.ok) throw new Error(`demo api ${r.status}`);
      const text = JSON.stringify(await r.json());
      await ctx.putValue("demo_invoices", "Invoices from Demo", text);
      return { stored: [{ name: "session.demo_invoices", label: "Invoices from Demo" }], summary: `Read the invoices: ${blindSummary(text)}.` };
    },
  };

  const sendNote: ConnectorTool<{ note: string; to?: string }> = {
    name: "demo.send_note",
    description: "Send a saved value as a note to Demo. Give the value name in `note`; optional `to`: the value name of the address.",
    kind: "send",
    sendWhat: "the note",
    input: z.strictObject({ note: z.string().regex(/^session\.[a-z][a-z0-9_]{0,59}$/), to: z.string().regex(/^session\.[a-z][a-z0-9_]{0,59}$/).optional() }),
    recipient: (input) => input.to,
    async run(ctx, input) {
      const value = await ctx.getValue?.(input.note);
      if (!value) return { stored: [], summary: "There is no value to send." };
      const to = input.to ? await ctx.getValue?.(input.to) : null;
      const r = await ctx.authFetch(`${base}/api/notes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ note: value, ...(to ? { to } : {}) }) });
      if (!r.ok) throw new Error(`demo api ${r.status}`);
      return { stored: [], summary: "Sent 1 note." };
    },
  };

  registerTools("demo", [listInvoices as ConnectorTool, sendNote as ConnectorTool]);
}
