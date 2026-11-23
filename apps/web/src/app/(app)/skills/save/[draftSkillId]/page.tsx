import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { RUNS_TERMS, SAVE_SOLDIER_TERMS as T, SOLDIER_TERMS, TERMS, type RecipeStep } from "@orchesh/shared";
import { Avatar } from "@/components/Avatar";
import { ListEmpty, ListError } from "@/components/states";
import { runNo } from "@/lib/list-format";
import { loadDraft } from "@/lib/save-soldier";
import { withRequestUser } from "@/lib/session";
import { SaveForm } from "./SaveForm";

export const metadata: Metadata = { title: T.pageTitle };

const zQueryText = z.string().trim().min(2).max(40).optional().catch(undefined);
const zSaveQuery = z.object({ name: zQueryText, agent: z.uuid().optional().catch(undefined), newAgent: zQueryText });

const isGateStep = (s: RecipeStep) => s.gate != null || s.by === "gate";

/**
 * Save the new soldier (FX8.2, SaveSoldier.html): review a draft skill (status "draft", not signed) that a training
 * run wrote: name, saved steps, your-turn steps, value names, placement "put it under: <officer> NN %", then
 * [save and sign]. Linked by the training engine as /skills/save/<draftSkillId>.
 */
export default async function SaveSoldierPage({ params, searchParams }: {
  params: Promise<{ draftSkillId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const id = z.uuid().safeParse((await params).draftSkillId);
  if (!id.success) notFound();
  const draft = await withRequestUser((tx) => loadDraft(tx, id.data));
  if (!draft) notFound();
  const { skill, subagent, files, runId, newVersion, placement, nextWho } = draft;
  // Initial form values from the chat's save_subagent card (?name=&agent=|newAgent=); anything off is ignored.
  const q = zSaveQuery.safeParse(await searchParams);
  const init = q.success ? q.data : {};
  const initialPlace = init.agent && placement.some((p) => p.agentId === init.agent) ? `agent:${init.agent}`
    : init.newAgent ? "new" : undefined;
  const best = placement[0];
  const who = newVersion ? (placement.find((p) => p.agentId === subagent.agentId)?.who ?? nextWho)
    : best && best.pct > 0 ? best.who : nextWho;
  const steps = files?.recipe.steps ?? [];
  const yours = steps.filter(isGateStep).length;
  const n = runId ? runNo(runId) : null;

  return (
    <>
      <nav className="crumb" aria-label={SOLDIER_TERMS.crumb}>
        <Link className="link readout" href="/runs">{TERMS.runs}</Link>
        <span className="muted" aria-hidden="true">/</span>
        {runId && n && (
          <>
            <Link className="link readout" href={`/runs/${runId}`}>{RUNS_TERMS.runLabel(n)}</Link>
            <span className="muted" aria-hidden="true">/</span>
          </>
        )}
        <span className="readout" aria-current="page">{T.crumbSave}</span>
      </nav>

      <section className="hero" aria-labelledby="save-title">
        <Avatar role="soldier" who={who} state={skill.status === "draft" ? "done" : "idle"} size={96} decorative />
        <div className="hero-text">
          <h1 id="save-title">{newVersion ? T.newVersionTitle(subagent.name) : T.pageTitle}</h1>
          <div className="meta">
            <span className="readout">{(files?.recipe.name ?? subagent.name).toLowerCase()}</span>
            {n && <span className="readout live">{T.trainingDone(n)}</span>}
            {files && <span className="readout">{SOLDIER_TERMS.stepsCount(steps.length, yours)}</span>}
          </div>
        </div>
      </section>

      {skill.status !== "draft" ? (
        <ListEmpty text={T.notDraft} who={who} action={{ label: SOLDIER_TERMS.title(subagent.name), href: `/skills/${subagent.id}` }} />
      ) : !files ? (
        <ListError what={T.savedSteps} text={T.checkFailed} action={{ label: TERMS.giveOrder, href: "/" }} />
      ) : (
        <SaveForm draftSkillId={skill.id} defaultName={(!newVersion && init.name) || subagent.name} placement={placement} nextWho={nextWho}
          newVersion={newVersion} currentAgentId={subagent.agentId} initialPlace={initialPlace}
          initialNewOfficer={initialPlace === "new" ? init.newAgent : undefined}>
          <section className="panel" aria-labelledby="save-steps">
            <div className="section-head">
              <h2 id="save-steps">{T.savedSteps}</h2>
              <span className="readout">{T.nextRun}</span>
            </div>
            <div className="well tablebox">
              <table>
                <caption className="sr-only">{SOLDIER_TERMS.stepsCaption}</caption>
                <thead>
                  <tr>
                    <th scope="col" className="num">{SOLDIER_TERMS.cols.no}</th>
                    <th scope="col">{SOLDIER_TERMS.cols.step}</th>
                    <th scope="col">{SOLDIER_TERMS.cols.valueFrom}</th>
                    <th scope="col">{SOLDIER_TERMS.cols.who}</th>
                  </tr>
                </thead>
                <tbody>
                  {steps.map((s, i) => (
                    <tr key={s.id}>
                      <th scope="row" className="num">{i + 1}</th>
                      <td>{s.intent}</td>
                      <td className="readout">{s.file ? SOLDIER_TERMS.sessionFile(s.file) : (s.value ?? "—")}</td>
                      <td className={isGateStep(s) ? "readout wait" : "readout"}>
                        {isGateStep(s) ? `${SOLDIER_TERMS.who.you}${s.gate ? `, ${s.gate.toLowerCase()}` : ""}` : SOLDIER_TERMS.who.replay}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="split">
            <section className="panel" aria-labelledby="save-gates">
              <div className="section-head"><h2 id="save-gates">{T.gates}</h2></div>
              {files.gates.length === 0 ? <p className="muted small">{SOLDIER_TERMS.noGates}</p> : (
                <ul className="well rows">
                  {files.gates.map((g) => (
                    <li key={`${g.kind}@${g.where.step_id}`}>
                      <div className="row-text">
                        <span className="row-title">{g.kind.toLowerCase()}</span>
                        <span className="readout wait">{SOLDIER_TERMS.gateAt(TERMS.gate, g.where.step_id)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="panel" aria-labelledby="save-values">
              <div className="section-head"><h2 id="save-values">{T.values}</h2></div>
              {Object.keys(files.fieldmap).length === 0 ? <p className="muted small">{T.noValues}</p> : (
                <ul className="well rows">
                  {Object.entries(files.fieldmap).map(([name, f]) => (
                    <li key={name}>
                      <div className="row-text">
                        <span className="row-title">{f.label}</span>
                        <span className="readout">{name}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </SaveForm>
      )}
    </>
  );
}
