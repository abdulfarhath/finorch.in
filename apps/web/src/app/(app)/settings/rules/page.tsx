import type { Metadata } from "next";
import { asc, rules } from "@orchesh/db";
import { RULES_TERMS as T, SHELL_TERMS, type RuleVerdict } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { ListEmpty } from "@/components/states";
import { isGovHost } from "@/lib/gov";
import { unpackTermsHash } from "@/lib/legality";
import { withRequestUser } from "@/lib/session";
import { SettingsTabs } from "../SettingsTabs";
import { CheckSiteForm } from "./CheckSiteForm";
import { govFillAllowed } from "./gov-flag";
import { ProposalActions, RowActions } from "./RuleControls";
import { zCheckSiteForm } from "./schema";

export const metadata: Metadata = { title: T.pageTitle };

const VERDICT_CLASS: Record<RuleVerdict, string> = { allow: "readout live", human: "readout wait", stop: "readout err" };
const day = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).toLowerCase();
const actionWord = (a: string) => T.actions[a] ?? a.replace(/_/g, " ");

/** "text — location" (how legality.ts stores an excerpt) → quote + cite. */
const splitExcerpt = (e: string) => {
  const i = e.lastIndexOf(" — ");
  return i > 0 ? { text: e.slice(0, i), cite: e.slice(i + 3) } : { text: e, cite: "" };
};

/** Settings › site rules (FX7.3, SettingsRules.html): waiting proposals, the user's rules, and the manual check form. */
export default async function RulesPage({ searchParams }: { searchParams: Promise<{ domain?: string | string[] }> }) {
  // ?domain= from the chat's "could not find the terms page" card; anything that is not a clean host is ignored.
  const domain = zCheckSiteForm.shape.domain.safeParse((await searchParams).domain).data;
  const all = await withRequestUser((tx) =>
    tx
      .select({
        id: rules.id, domain: rules.domain, action: rules.action, verdict: rules.verdict, reviewNeeded: rules.reviewNeeded,
        approvedAt: rules.approvedAt, updatedAt: rules.updatedAt, excerpts: rules.excerpts, termsHash: rules.termsHash,
      })
      .from(rules)
      .orderBy(asc(rules.domain), asc(rules.action)),
  );
  const fill = govFillAllowed();
  const waiting = all.filter((r) => !r.approvedAt && !r.reviewNeeded);
  const hasGov = all.some((r) => isGovHost(r.domain));

  return (
    <>
      <SettingsTabs current="rules" />

      {waiting.length > 0 && (
        <section className="panel" aria-labelledby="wait-h">
          <div className="section-head">
            <h2 id="wait-h">{T.waitingHeading}</h2>
            <span className="readout wait">{SHELL_TERMS.open(waiting.length)}</span>
          </div>
          {waiting.map((r) => {
            const ex = r.excerpts[0] ? splitExcerpt(r.excerpts[0]) : null;
            const terms = unpackTermsHash(r.termsHash)?.url;
            const govFixed = isGovHost(r.domain) && !fill;
            return (
              <div key={r.id} className="well card">
                <div className="line">
                  <Avatar role="soldier" who="shopping" state="waiting" size={40} decorative />
                  <div className="row-text">
                    <span className="row-title">{T.ruleOn(r.domain, actionWord(r.action))}</span>
                    <span className="readout">{T.proposes(govFixed ? T.verdict.human : T.verdict[r.verdict])}</span>
                  </div>
                </div>
                {ex && (
                  <blockquote className="quote">
                    {ex.text}
                    {(ex.cite || terms) && (
                      <cite>
                        {ex.cite}
                        {ex.cite && terms ? ", " : ""}
                        {terms && <a className="link" href={terms} target="_blank" rel="noopener noreferrer">{T.termsLink}</a>}
                      </cite>
                    )}
                  </blockquote>
                )}
                <ProposalActions ruleId={r.id} domain={r.domain} proposed={r.verdict} govFixed={govFixed} />
              </div>
            );
          })}
        </section>
      )}

      <section className="panel" aria-labelledby="rules-h">
        <div className="section-head"><h2 id="rules-h">{T.rulesHeading}</h2></div>
        {all.length === 0 ? (
          <ListEmpty text={T.empty} />
        ) : (
          <div className="well tablebox">
            <table>
              <thead>
                <tr>
                  <th scope="col">{T.cols.site}</th>
                  <th scope="col">{T.cols.action}</th>
                  <th scope="col">{T.cols.verdict}</th>
                  <th scope="col">{T.cols.state}</th>
                  <th scope="col">{T.cols.terms}</th>
                  <th scope="col" className="num">{T.cols.since}</th>
                  <th scope="col"><span className="sr-only">{T.cols.change}</span></th>
                </tr>
              </thead>
              <tbody>
                {all.map((r) => {
                  const gov = isGovHost(r.domain);
                  const locked = gov && !fill;
                  const confirmed = !!r.approvedAt;
                  const terms = unpackTermsHash(r.termsHash)?.url;
                  return (
                    <tr key={r.id}>
                      <th scope="row">{r.domain}</th>
                      <td className="readout">{actionWord(r.action)}</td>
                      <td className={locked ? VERDICT_CLASS.human : VERDICT_CLASS[r.verdict]}>
                        {locked ? T.verdictFixed : T.verdict[r.verdict]}
                      </td>
                      <td className={confirmed ? "readout" : "readout wait"}>
                        {r.reviewNeeded ? T.reviewNeeded : confirmed ? T.confirmed : T.waiting}
                      </td>
                      <td className="readout">
                        {terms ? <a className="link" href={terms} target="_blank" rel="noopener noreferrer">{T.termsLink}</a> : T.noTerms}
                      </td>
                      <td className="num readout">{day(r.approvedAt ?? r.updatedAt)}</td>
                      <td className="act">
                        <RowActions ruleId={r.id} domain={r.domain} verdict={r.verdict} confirmed={confirmed} locked={locked} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {hasGov && <p className="note">{fill ? T.govFill : T.govFixed}</p>}
      </section>

      <section className="panel" aria-labelledby="check-h">
        <div className="section-head"><h2 id="check-h">{T.checkHeading}</h2></div>
        <CheckSiteForm domain={domain} />
      </section>
    </>
  );
}
