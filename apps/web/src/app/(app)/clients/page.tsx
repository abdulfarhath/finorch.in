import type { Metadata } from "next";
import Link from "next/link";
import { clientFields, clients, consents, desc, eq, sql } from "@orchesh/db";
import { FIELD_KEYS, kindLabel } from "@/lib/clients";
import { withRequestUser } from "@/lib/session";
import { AddClientForm } from "./AddClientForm";
import { ConsentState, consentStatus } from "./ConsentState";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage() {
  const { list, filled, consented } = await withRequestUser(async (tx) => {
    const list = await tx
      .select({ id: clients.id, displayName: clients.displayName, kind: clients.kind, restricted: clients.restricted })
      .from(clients)
      .orderBy(desc(clients.createdAt));
    const counts = await tx
      .select({ clientId: clientFields.clientId, n: sql<number>`count(*)::int` })
      .from(clientFields)
      .where(eq(clientFields.valid, true))
      .groupBy(clientFields.clientId);
    const withConsent = await tx.selectDistinct({ clientId: consents.clientId }).from(consents);
    return {
      list,
      filled: new Map(counts.map((c) => [c.clientId, c.n])),
      consented: new Set(withConsent.map((c) => c.clientId)),
    };
  });
  const total = FIELD_KEYS.length;

  return (
    <div className="flex flex-col gap-6 p-6">
      <h1 className="text-xl font-semibold">Clients</h1>

      <section aria-labelledby="add-heading" className="max-w-xl rounded-xl border bg-surface p-4">
        <h2 id="add-heading" className="mb-3 font-medium">
          Add client
        </h2>
        <AddClientForm />
      </section>

      <section aria-labelledby="list-heading" className="rounded-xl border bg-surface">
        <h2 id="list-heading" className="sr-only">
          Client list
        </h2>
        {list.length === 0 ? (
          <div className="flex flex-col items-start gap-2 p-6">
            <p className="text-sm text-text-dim">No clients yet.</p>
            <a href="#displayName" className="text-sm text-purple-light underline underline-offset-2">
              Add your first client
            </a>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-dim">
              <tr className="h-8 border-b">
                <th scope="col" className="px-3 font-medium">Name</th>
                <th scope="col" className="px-3 font-medium">Kind</th>
                <th scope="col" className="px-3 font-medium">Consent</th>
                <th scope="col" className="px-3 font-medium">Fields filled</th>
              </tr>
            </thead>
            <tbody>
              {list.map((c) => (
                <tr key={c.id} className="h-9 border-b last:border-b-0 hover:bg-surface-2">
                  <td className="px-3">
                    <Link href={`/clients/${c.id}`} className="font-medium hover:underline">
                      {c.displayName}
                    </Link>
                  </td>
                  <td className="px-3 text-text-dim">{kindLabel(c.kind)}</td>
                  <td className="px-3">
                    <ConsentState status={consentStatus(consented.has(c.id), c.restricted)} />
                  </td>
                  <td className="px-3 font-mono">
                    {filled.get(c.id) ?? 0} / {total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
