/**
 * A chat reply that answers a run waiting for a value (training ASK, replay MISSING_DATA hold), instead of being
 * routed as a new order. Server only; every function takes the caller's RLS tx (`withRequestUser`).
 *
 * PRIVACY (R2, R3): the reply text is a value: it goes through the same path as the missing_data card
 * (`submitMissingData` -> encrypted session value). It is not PII-scanned (it never reaches an AI call), not stored
 * in the chat (the user turn is a neutral "(answer saved for: <label>)") and never logged; audit rows carry names only.
 */
import { and, chatTaskState, desc, eq, gateEvents, inArray, isNull, messages, runs, sql, type Tx } from "@orchesh/db";
import { CHOICE_TERMS, labelOfName } from "@orchesh/shared";
import type { MissingDataData } from "@/components/templates/schemas";
import { runName } from "./list-format";
import { appendCard, textCard } from "./orchestrator-chat";
import { runValueInfo } from "./sessions";
import { submitMissingData } from "./sessions-api";

type WaitingAsk = {
  runId: string;
  runName: string;
  sessionId: string;
  /** The asked items (names, labels, types) as the card shows them; never a value. */
  items: MissingDataData["items"];
  /** Plain label of the one asked value (session label), for "Answer: <label>". */
  label: string;
};



/** The newest run of this chat that waits for a value, with what it asks. null when none waits. */
export async function waitingAsk(tx: Tx, chatId: string): Promise<WaitingAsk | null> {
  const rows = await tx.select({ id: runs.id, goal: runs.goal, mode: runs.mode, status: runs.status, ls: runs.loopState, sessionId: runs.sessionId, gate: gateEvents.kind })
    .from(runs)
    // M6 E4: the run of THIS chat (its task's run), not the run of the chat the session points at now.
    .innerJoin(chatTaskState, eq(chatTaskState.runId, runs.id))
    .leftJoin(gateEvents, and(eq(gateEvents.runId, runs.id), isNull(gateEvents.closedAt)))
    .where(and(eq(chatTaskState.chatId, chatId), inArray(runs.status, ["waiting_human", "paused", "running", "queued"])))
    .orderBy(desc(runs.updatedAt)).limit(5);
  for (const r of rows) {
    const tr = r.ls.training;
    const asked = r.mode === "training"
      ? (r.status === "waiting_human" && tr?.phase === "ask" && tr.ask?.length ? tr.ask : null)
      : (r.gate === "MISSING_DATA" ? [] : null); // replay: the card says which names
    if (!asked) continue;
    const [m] = await tx.select({ card: messages.card }).from(messages)
      .where(and(eq(messages.chatId, chatId), sql`${messages.card}->>'t' = 'missing_data'`, sql`${messages.card}->'data'->>'runId' = ${r.id}`))
      .orderBy(desc(messages.createdAt)).limit(1);
    const cardItems = ((m?.card as { data?: MissingDataData } | undefined)?.data?.items ?? []);
    const items: MissingDataData["items"] = asked.length
      ? asked.map((n) => cardItems.find((i) => i.key === n) ?? { key: n, label: labelOfName(n).slice(0, 120), type: n.startsWith("file.") ? "file" : "text" })
      : cardItems;
    if (!items.length) continue;
    const vals = await runValueInfo(tx, r.id); // CORE2-1: the run's own value names
    const one = items[0]!;
    const label = (vals.find((v) => v.name === one.key)?.label || one.label || labelOfName(one.key)).slice(0, 80);
    return { runId: r.id, runName: runName({ goal: r.goal }), sessionId: r.sessionId, items, label };
  }
  return null;
}

/** D-choices: the option a typed reply names (exact label, case and spaces do not count), or null. */
export function optionOf(text: string, choices: readonly string[]): string | null {
  const norm = (s: string) => s.replace(/[\s\u200b]+/g, " ").trim().toLowerCase();
  const want = norm(text);
  return choices.find((c) => norm(c) === want) ?? null;
}

/**
 * Answers `w` with the reply text: one typed value -> saved like the card (then the caller resumes the run after
 * commit); more values or a file -> no guess, the card again at the bottom. Returns what the caller needs.
 */
export async function answerWaiting(
  tx: Tx,
  user: { id: string },
  chatId: string,
  w: WaitingAsk,
  text: string,
): Promise<{ saved: string[]; status: string }> {
  const one = w.items.length === 1 ? w.items[0]! : null;
  // D-choices R2: a typed reply to a choice card is one of its options, matched by code (exact label; case and spaces do
  // not count). The option's own label is what is saved: the page's text, so code can click it.
  if (one?.type === "choice") {
    const pick = optionOf(text, one.choices ?? []);
    if (pick === null) {
      await appendCard(tx, user.id, "user", textCard(`(Reply not kept: it is not one of the options for ${w.label}.)`), { chatId });
      const msg = CHOICE_TERMS.notAnOption(one.choices ?? []);
      await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
      await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { runId: w.runId, items: w.items } }, { chatId });
      return { saved: [], status: msg };
    }
    text = pick;
  }
  if (!one || one.type === "file") {
    const n = w.items.length;
    await appendCard(tx, user.id, "user", textCard(`(Reply not kept: run ${w.runName} waits for ${n === 1 ? "a file or a choice" : `${n} values`}.)`), { chatId });
    const msg = `Run ${w.runName} waits for ${n} ${n === 1 ? "value" : "values"}. Fill the card below.`;
    await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
    await appendCard(tx, user.id, "assistant", { t: "missing_data", v: 1, data: { runId: w.runId, items: w.items } }, { chatId });
    return { saved: [], status: msg };
  }
  // Same server path and checks as the card's "save and continue" (checkValue: length cap, the name's validator).
  const r = await submitMissingData(tx, user, { sessionId: w.sessionId, runId: w.runId, values: [{ key: one.key, value: text }], fileKeys: [] });
  if (r.filled.length) {
    await appendCard(tx, user.id, "user", textCard(`(answer saved for: ${w.label})`), { chatId });
    const msg = `Saved as ${w.label}. The run goes on.`;
    await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
    return { saved: r.filled, status: msg };
  }
  const why = r.errors[0]?.error ?? "The value could not be saved.";
  await appendCard(tx, user.id, "user", textCard(`(answer for ${w.label} not kept)`), { chatId });
  const msg = `Not saved as ${w.label}: ${why} Run ${w.runName} still waits. Type the ${w.label} again, or fill the card above.`;
  await appendCard(tx, user.id, "assistant", textCard(msg), { chatId });
  return { saved: [], status: msg };
}
