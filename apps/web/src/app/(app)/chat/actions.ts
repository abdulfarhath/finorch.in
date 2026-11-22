"use server";

/** Home chat server actions (B7.1). Every input is checked with zod; cards are built by server code (R13). */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { scanPii } from "@orchesh/ai-proxy";
import { closeGate, createRun, RunError, SessionError } from "@orchesh/db";
import { zCard, zRunMode } from "@orchesh/shared";
import { zChatAction } from "@/components/cards/actions";
import type { ErrorCardData } from "@/components/cards/schema";
import { auditAs } from "@/lib/audit";
import { applyRunMode } from "@/lib/gov";
import { aiErrorCard, route } from "@/lib/orchestrator";
import { appendCard, runSession } from "@/lib/orchestrator-chat";
import { RuleError, confirmRule } from "@/lib/rules";
import { runStatusChanged } from "@/lib/runs";
import { withRequestUser } from "@/lib/session";
import { extractHosts, MAX_HOSTS, siteCards, suggestedSkillHosts } from "@/lib/site-check";

/** `checking`: hosts whose terms check the page now starts with POST /api/site-check (A-88). */
export type ChatResult = { error?: string; runId?: string; checking?: string[] };

const C = zCard.enum;
const zMessage = z.string().trim().min(1, "Type a message.").max(400, "Keep the message under 400 characters.");
const who = (user: { id: string }) => ({ userId: user.id, actor: "user" });

/**
 * Stores the user's message and the reply card. A message that looks like PII is not stored and not routed.
 * Then the site rule cards for hosts linked in the message or used by the suggested skill (lib/site-check.ts);
 * hosts with no rule yet are returned in `checking`.
 */
export async function sendMessage(input: string): Promise<ChatResult> {
  const p = zMessage.safeParse(input);
  if (!p.success) return { error: p.error.issues[0]?.message ?? "Invalid message." };
  const message = p.data;
  const checking = await withRequestUser(async (tx, user) => {
    const pii = scanPii([message]).length > 0;
    await appendCard(tx, user.id, "user", { card: C.text, text: pii ? "(Message not kept: it looked like personal data.)" : message });
    if (pii) {
      await appendCard(tx, user.id, "assistant", aiErrorCard("pii_blocked"));
      return [];
    }
    const reply = await route(tx, user.id, message);
    await appendCard(tx, user.id, "assistant", reply);
    const linked = extractHosts(message);
    const fromSkill = (await suggestedSkillHosts(tx, reply)).filter((h) => !linked.includes(h));
    const hosts = [...linked.map((host) => ({ host, linked: true })), ...fromSkill.map((host) => ({ host, linked: false }))];
    return siteCards(tx, user.id, hosts.slice(0, MAX_HOSTS));
  });
  revalidatePath("/");
  return checking.length ? { checking } : {};
}

/** Expected refusal → an error card in the chat + the message for the live region. Anything else is rethrown. */
async function refuse(e: unknown): Promise<ChatResult> {
  if (!(e instanceof RunError || e instanceof RuleError || e instanceof SessionError)) throw e;
  const card: ErrorCardData = { card: C.error, message: e.message.slice(0, 300), next: null };
  await withRequestUser((tx, user) => appendCard(tx, user.id, "assistant", card));
  revalidatePath("/");
  return { error: e.message };
}

/** Server side of a card button. Navigation actions (teach, open_*) are done by the page itself. */
export async function runAction(input: unknown): Promise<ChatResult> {
  const p = zChatAction.safeParse(input);
  if (!p.success) return { error: "Invalid action." };
  const a = p.data;

  if (a.type === "start_run") {
    // Same path as POST /api/runs: run of the soldier's signed skill, gov run mode (R11), audit.
    try {
      const run = await withRequestUser(async (tx, user) => {
        const session = await runSession(tx, user.id, a);
        const created = await createRun(tx, { userId: user.id, sessionId: session.id, mode: zRunMode.enum.prepare, subagentId: a.subagentId });
        const r = { ...created, mode: await applyRunMode(tx, created) };
        await auditAs(tx, who(user), "run.create", r.id, `session ${session.id} · subagent ${a.subagentId} · skill ${r.skillId} · ${r.mode}`);
        const mode = r.mode === zRunMode.enum.replay ? "Replay" : "Prepare + check";
        await appendCard(tx, user.id, "assistant", { card: C.text, text: `Run started (${mode} mode). Follow it in the Orchesh side panel.` });
        return r;
      });
      revalidatePath("/");
      return { runId: run.id };
    } catch (e) {
      return refuse(e);
    }
  }

  if (a.type === "continue") {
    // R1: the human finished the gate. Close it; the run loop hears the status change and takes a fresh snapshot.
    try {
      const run = await withRequestUser(async (tx, user) => {
        const r = await closeGate(tx, a.runId);
        await auditAs(tx, who(user), "run.continue", r.id, r.status);
        return r;
      });
      runStatusChanged(run.id, run.status);
      revalidatePath("/");
      return {};
    } catch (e) {
      return refuse(e);
    }
  }

  if (a.type === "confirm_rule") {
    try {
      await withRequestUser((tx, user) => confirmRule(tx, user, a.ruleId, a.verdict));
      revalidatePath("/");
      return {};
    } catch (e) {
      return refuse(e);
    }
  }

  return { error: "This action opens a page." };
}
