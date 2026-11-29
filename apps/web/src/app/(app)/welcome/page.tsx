import type { Metadata } from "next";
import Link from "next/link";
import { TERMS, WELCOME_TERMS as T } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { loadWelcome, type WelcomeStep } from "@/lib/shell-data";

export const metadata: Metadata = { title: T.pageTitle };

const STEP_HREF: Record<WelcomeStep["key"], string> = {
  mfa: "/settings/security",
  key: "/settings",
  // shortcut: install links to the existing pairing page — upgrade: point at the extension install page when FX8.4 / FX2.1 settle where pairing lives
  extension: "/settings/devices/pair",
};

const STATE_CLASS = { done: "readout live", next: "readout wait", todo: "readout" } as const;

/** First-time setup (FX8.6, Welcome.html): MFA, API key, extension; then meet the officers. */
export default async function WelcomePage() {
  const { name, steps, officers } = await loadWelcome();
  const firstOpen = steps.findIndex((s) => !s.done);
  const done = steps.filter((s) => s.done).length;
  const soldiers = officers.reduce((n, o) => n + o.soldiers, 0);
  const first = name.trim().split(/\s+/)[0] ?? name;

  return (
    <>
      <section className="lead" aria-labelledby="welcome-title">
        <Avatar role="orchestrator" size={150} label={TERMS.orchestrator} />
        <div className="lead-text">
          <h1 id="welcome-title">{T.title(first.toLowerCase())}</h1>
          <p>{T.lead}</p>
          <ul className="counts">
            <li className={done === steps.length ? "readout live" : "readout wait"}>{T.doneCount(done, steps.length)}</li>
          </ul>
        </div>
      </section>

      <div className="well tablebox">
        <table>
          <thead>
            <tr>
              <th scope="col">{T.cols.step}</th>
              <th scope="col">{T.cols.why}</th>
              <th scope="col">{T.cols.state}</th>
              <th scope="col"><span className="sr-only">{T.cols.action}</span></th>
            </tr>
          </thead>
          <tbody>
            {steps.map((s, i) => {
              const state = s.done ? "done" : i === firstOpen ? "next" : "todo";
              const words = T.steps[s.key];
              return (
                <tr key={s.key}>
                  <th scope="row">{words.title}</th>
                  <td>{words.why}</td>
                  <td className={STATE_CLASS[state]}>{T.state[state]}</td>
                  <td className="act">
                    <Link className="btn btn--secondary btn--sm" href={STEP_HREF[s.key]} aria-label={`${s.done ? T.view : words.act}: ${words.title}`}>
                      {s.done ? T.view : words.act}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {officers.length > 0 && (
        <section className="panel" aria-labelledby="welcome-officers">
          <div className="section-head">
            <h2 id="welcome-officers">{T.officersTitle}</h2>
            <span className="readout">{T.officerSummary(officers.length, soldiers)}</span>
          </div>
          <ul className="officers">
            {officers.map((o) => (
              <li key={o.id} className="well officer">
                <Avatar role="agent" palette={o.who} working={o.state === "working"} size={96} decorative />
                <h3>{o.name.toLowerCase()}</h3>
                <span className={o.state === "working" ? "readout live" : o.state === "waiting" ? "readout wait" : "readout"}>
                  {TERMS.stateLabel[o.state]}
                </span>
                <span className="small muted">{T.soldierCount(o.soldiers)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div>
        <Link className="btn btn--primary" href="/">{T.firstOrder}</Link>
      </div>
    </>
  );
}
