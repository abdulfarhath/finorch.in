import type { Metadata } from "next";
import { eq, users } from "@orchesh/db";
import { CREDITS_PAGE_TERMS as T, stopAboveOf } from "@orchesh/shared";
import { balance, planOf, recentLedger, sums } from "@/lib/credits/ledger";
import { creditsOn } from "@/lib/credits/meter";
import { withRequestUser } from "@/lib/session";
import { BuyCredits, CreditStopCard } from "./CreditControls";
import { CreditsView } from "./CreditsView";

export const metadata: Metadata = { title: T.pageTitle };

const SHOWN = 50;

/**
 * Credits plan: Settings > Credits. The balance (with what running tasks hold), the plan, the read-only ledger history and
 * the "stop a task above" setting. With credits on, opening the page grants this month's plan credits (the same lazy
 * grant a task start does); with credits off it only reads. D6: no payments, the buy button only says so.
 */
export default async function SettingsCreditsPage() {
  const on = creditsOn();
  const data = await withRequestUser(async (tx, user) => {
    const money = on ? await balance(tx, user.id, new Date()) : await sums(tx, user.id);
    const [u] = await tx.select({ settings: users.settings }).from(users).where(eq(users.id, user.id)).limit(1);
    return { money, plan: await planOf(tx, user.id), lines: await recentLedger(tx, user.id, SHOWN), stopAbove: stopAboveOf(u?.settings.creditStopAbove) };
  });
  return (
    <CreditsView
      data={{ on, money: data.money, plan: data.plan, lines: data.lines, shown: SHOWN }}
      buy={<BuyCredits />}
      stop={<CreditStopCard value={data.stopAbove} />}
    />
  );
}
