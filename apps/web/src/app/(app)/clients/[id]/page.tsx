import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Download } from "lucide-react";
import { z } from "zod";
import { desc, documents, eq } from "@orchesh/db";
import { DOC_KEYS, FIELDS, GROUPS, kindLabel, type DocKey } from "@/lib/clients";
import { ClientError, getClient, loadProfile } from "@/lib/clients-server";
import { CONSENT_VERSION, latestConsent } from "@/lib/consent";
import { withRequestUser } from "@/lib/session";
import { setClientHold } from "../actions";
import { ConsentState, consentStatus } from "../ConsentState";
import { HoldState, LegalHold } from "../LegalHold";
import { ConsentForm } from "./ConsentForm";
import { DeleteDocumentButton, DocumentUpload } from "./Documents";
import { FieldRow } from "./FieldRow";

export const metadata: Metadata = { title: "Client" };

const fmtDate = (d: Date) => d.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const clientId = id.data;

  const data = await withRequestUser(async (tx) => {
    try {
      const client = await getClient(tx, clientId);
      const profile = await loadProfile(tx, clientId);
      const docs = await tx
        .select({ id: documents.id, key: documents.key, mime: documents.mime, sha256: documents.sha256, createdAt: documents.createdAt })
        .from(documents)
        .where(eq(documents.clientId, clientId))
        .orderBy(desc(documents.createdAt));
      const consent = await latestConsent(tx, clientId);
      return { client, profile, docs, consent };
    } catch (e) {
      if (e instanceof ClientError) return null;
      throw e;
    }
  });
  if (!data) notFound();
  const { client, profile, docs, consent } = data;
  const status = consentStatus(!!consent, client.restricted);
  const locked = client.restricted;

  return (
    <div className="flex max-w-4xl flex-col gap-6 p-6">
      <div className="flex flex-col gap-1">
        <Link href="/clients" className="self-start text-sm text-text-dim hover:text-text">
          Clients
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">{client.displayName}</h1>
          <span className="text-sm text-text-dim">{kindLabel(client.kind)}</span>
          <ConsentState status={status} />
          <HoldState held={client.legalHold} />
        </div>
        <p className="text-sm text-text-dim">
          Personal values are stored encrypted and shown masked. Use Show to see one value; each view is logged.
        </p>
      </div>

      {GROUPS.map((g) => (
        <section key={g.id} aria-labelledby={`group-${g.id}`} className="rounded-xl border bg-surface">
          <h2 id={`group-${g.id}`} className="border-b px-3 py-2 font-medium">
            {g.label}
          </h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-dim">
              <tr className="h-8 border-b">
                <th scope="col" className="w-48 px-3 font-medium">Field</th>
                <th scope="col" className="px-3 font-medium">Value</th>
                <th scope="col" className="w-32 px-3 font-medium">State</th>
                <th scope="col" className="w-44 px-3 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {profile
                .filter((f) => FIELDS[f.key].group === g.id)
                .map((f) => (
                  <FieldRow key={f.key} clientId={clientId} field={f} locked={locked} />
                ))}
            </tbody>
          </table>
        </section>
      ))}

      <section aria-labelledby="docs-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <h2 id="docs-heading" className="font-medium">Documents</h2>
        {docs.length === 0 ? (
          <p className="text-sm text-text-dim">No documents yet. Upload one below.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-text-dim">
              <tr className="h-8 border-b">
                <th scope="col" className="px-3 font-medium">Document</th>
                <th scope="col" className="px-3 font-medium">Type</th>
                <th scope="col" className="px-3 font-medium">Uploaded</th>
                <th scope="col" className="px-3 font-medium">SHA-256</th>
                <th scope="col" className="px-3 font-medium"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => {
                const label = DOC_KEYS[d.key as DocKey] ?? d.key;
                return (
                  <tr key={d.id} className="h-9 border-b last:border-b-0">
                    <td className="px-3">{label}</td>
                    <td className="px-3 text-text-dim">{d.mime.split("/")[1]?.toUpperCase()}</td>
                    <td className="px-3 font-mono text-text-dim">{fmtDate(d.createdAt)}</td>
                    <td className="px-3 font-mono text-text-dim" title={d.sha256}>{d.sha256.slice(0, 12)}…</td>
                    <td className="px-3 text-right">
                      <a
                        href={`/api/clients/${clientId}/documents/${d.id}`}
                        download
                        className="mr-1 inline-flex h-8 items-center gap-2 rounded-lg px-3 text-sm font-medium text-text-dim hover:bg-surface-2 hover:text-text"
                      >
                        <Download aria-hidden className="size-4 shrink-0" />
                        Download<span className="sr-only"> {label}</span>
                      </a>
                      {!locked && <DeleteDocumentButton clientId={clientId} documentId={d.id} label={label} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!locked && <DocumentUpload clientId={clientId} />}
      </section>

      <section aria-labelledby="consent-heading" className="flex flex-col gap-3 rounded-xl border bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="consent-heading" className="font-medium">Consent</h2>
          <ConsentState status={status} />
        </div>
        {status === "restricted" && (
          <p className="text-sm text-text-dim">This client asked for erasure. Runs and edits are blocked; records are kept for legal retention.</p>
        )}
        {status === "missing" && (
          <p className="text-sm text-text-dim">Runs for this client are blocked until you record the client&apos;s consent.</p>
        )}
        {consent && (
          <p className="text-sm text-text-dim">
            Version <span className="font-mono">{consent.version}</span>, signed {fmtDate(consent.signedAt)}
            {consent.s3Key ? ", signed copy on file." : ", no signed copy uploaded."}
          </p>
        )}
        {!locked && <ConsentForm clientId={clientId} version={CONSENT_VERSION} hasConsent={!!consent} />}
      </section>

      <section aria-labelledby="hold-heading" className="rounded-xl border bg-surface p-4">
        <LegalHold
          held={client.legalHold}
          covers="this client's profile, documents, tasks, runs and evidence"
          action={setClientHold.bind(null, clientId)}
        />
      </section>
    </div>
  );
}
