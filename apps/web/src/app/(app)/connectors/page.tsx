import type { Metadata } from "next";
import { listConnectorInterest } from "@orchesh/db";
import { CONNECTOR_TERMS as T } from "@orchesh/shared";
import { extensionId } from "@/lib/extension-id";
import { withRequestUser } from "@/lib/session";
import { ConnectorsView } from "./ConnectorsView";

export const metadata: Metadata = { title: T.title };

/**
 * Connectors (owner, 6 Dec 2026, D-156): the apps FINORCH can link to. The browser extension and uploads work today;
 * the others show how they will connect and what they wait for, with "notify me". The catalog is one data file
 * (packages/shared/src/connectors.ts); this page reads only which ones the user asked to hear about (RLS).
 */
export default async function ConnectorsPage() {
  const interested = await withRequestUser((tx) => listConnectorInterest(tx));
  return (
    <>
      <div className="section-head"><h1>{T.title}</h1></div>
      <p className="note">{T.lead}</p>
      <ConnectorsView interested={interested} extensionId={extensionId()} />
    </>
  );
}
