/**
 * Reminder job (B9.1, A-12, A-44): in-app only. Due deadlines (dueReminders) become one `text` card each in the
 * owner's chat; the right panel already lists them (listReminders). Per user, the lock (SKIP LOCKED), the cards and
 * markReminded share one app-role transaction (RLS), so a reminder is shown at most once per IST day.
 * The jobs pool only finds which users have something due.
 */
import { dueReminders, markReminded, withUser, type DeadlineKind, type Db } from "@orchesh/db";
import { zCard } from "@orchesh/shared";
import { appDb } from "../db";
import { appendCard } from "../orchestrator-chat";
import { DEADLINE_LABEL, listReminders, type Reminder } from "../reminders";

const day = (d: Date) => d.toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" });

const when = (r: Pick<Reminder, "daysLeft" | "dueAt">) => {
  const n = r.daysLeft;
  const rel = n > 1 ? `in ${n} days` : n === 1 ? "tomorrow" : n === 0 ? "today" : `${-n} day${n === -1 ? "" : "s"} ago`;
  return `${rel} (${day(r.dueAt)})`;
};

export async function remindersJob(jobs: Db): Promise<string> {
  const now = new Date();
  const users = await jobs.transaction(async (tx) => [...new Set((await dueReminders(tx, now)).map((d) => d.userId))]);
  let sent = 0;
  for (const userId of users) {
    try {
      sent += await withUser(appDb(), userId, async (tx) => {
        const due = await dueReminders(tx, now);
        if (due.length === 0) return 0;
        const facts = new Map((await listReminders(tx, now)).map((r) => [r.id, r]));
        for (const d of due) {
          const f = facts.get(d.id);
          const label = DEADLINE_LABEL[d.kind as DeadlineKind] ?? d.kind;
          const text = f
            ? `Reminder: ${label} for ${f.clientName} (${f.subagentName}) is due ${when(f)}.`
            : `Reminder: ${label} is due ${when({ dueAt: d.dueAt, daysLeft: Math.ceil((d.dueAt.getTime() - now.getTime()) / 86_400_000) })}.`;
          await appendCard(tx, userId, "assistant", { card: zCard.enum.text, text: text.slice(0, 400) });
        }
        await markReminded(tx, due.map((d) => d.id), now);
        return due.length;
      });
    } catch (e) {
      console.error(`jobs: reminders for one user failed: ${e instanceof Error ? e.name : "error"}`);
    }
  }
  return `sent ${sent} reminders to ${users.length} users`;
}
