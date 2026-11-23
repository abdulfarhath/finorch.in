import type { Metadata } from "next";
import Link from "next/link";
import { SESSION_TERMS as T, TERMS } from "@orchesh/shared";
import { requireUser } from "@/lib/session";
import { newSessionTitle } from "@/lib/sessions";
import { NewSessionForm } from "./NewSessionForm";

export const metadata: Metadata = { title: T.newTitle };

/**
 * "new session" (side nav, FX4.5 a). A form, not a GET that creates: the nav link may be prefetched.
 * The name is optional; empty = date and time. Creating lands on the session page.
 */
export default async function NewSessionPage() {
  await requireUser();
  return (
    <>
      <nav className="crumb" aria-label="Breadcrumb">
        <Link className="link readout" href="/">{TERMS.home}</Link> <span className="muted" aria-hidden="true">/</span>{" "}
        <Link className="link readout" href="/sessions">{T.listTitle}</Link> <span className="muted" aria-hidden="true">/</span>{" "}
        <span className="readout" aria-current="page">{T.newTitle}</span>
      </nav>
      <div className="section-head"><h1>{T.newTitle}</h1></div>
      <p className="muted">{T.newLead}</p>
      <NewSessionForm fallback={newSessionTitle()} />
    </>
  );
}
