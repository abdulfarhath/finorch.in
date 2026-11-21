"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, LoaderCircle, Sparkles } from "lucide-react";
import { z } from "zod";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ChatCard } from "@/components/cards/Card";
import type { OnAction } from "@/components/cards/actions";
import { Button } from "@/components/ui/button";
import type { ThreadMessage } from "@/lib/orchestrator-chat";
import { cn } from "@/lib/utils";
import { runAction, sendMessage } from "./actions";

/** Extension reply to `{t:"run"}` (apps/extension/src/messages.ts AppReply). Untrusted: checked with zod. */
const zExtError = z.enum(["not_paired", "busy", "no_page", "failed"]);
const zAppReply = z.union([z.strictObject({ ok: z.literal(true) }), z.strictObject({ ok: z.literal(false), error: zExtError })]);

const REPLY_WORDS: Record<"ok" | "none" | z.infer<typeof zExtError>, string> = {
  ok: "Run started. The extension picked it up.",
  not_paired: "Run started, but the extension is not paired. Pair it in Settings, Devices.",
  busy: "Run started. The extension is busy with another run or a Teach session.",
  no_page: "Run started. Open the portal in a tab the extension may use, then start it from the side panel.",
  failed: "Run started, but the extension did not pick it up. Open the side panel.",
  none: "Run started. Open the Orchesh extension side panel to follow it.",
};

type ExtRuntime = { sendMessage?: (id: string, msg: unknown) => Promise<unknown> };

/** Tells the extension about a new run (externally_connectable). No extension or no id → a hint, never an error. */
async function tellExtension(extensionId: string | null, runId: string): Promise<string> {
  const rt = (globalThis as { chrome?: { runtime?: ExtRuntime } }).chrome?.runtime;
  if (!extensionId || !rt?.sendMessage) return REPLY_WORDS.none;
  let raw: unknown = null;
  try {
    raw = await rt.sendMessage(extensionId, { t: "run", run_id: runId });
  } catch {
    return REPLY_WORDS.none;
  }
  const r = zAppReply.safeParse(raw);
  if (!r.success) return REPLY_WORDS.failed;
  return r.data.ok ? REPLY_WORDS.ok : REPLY_WORDS[r.data.error];
}

/** Home chat: thread from the DB (server-rendered), input `#ask` (the `/` shortcut in TopBar focuses it). */
export function Chat({ thread, extensionId }: { thread: ThreadMessage[]; extensionId: string | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => endRef.current?.scrollIntoView({ block: "end" }), [thread.length]);

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || pending) return;
    setStatus("");
    start(async () => {
      const r = await sendMessage(t);
      if (r.error) setStatus(r.error);
      else setText("");
    });
  }

  const onAction: OnAction = (a) => {
    switch (a.type) {
      case "teach":
        return router.push(a.agentId ? `/teach?agent=${a.agentId}` : "/teach");
      case "open_review":
        return router.push(`/runs/${a.runId}/review`);
      case "open_run":
        return router.push(`/runs/${a.runId}`);
      case "open_client":
        return router.push(a.clientId ? `/clients/${a.clientId}` : "/clients");
      case "open_evidence":
        window.open(`/api/evidence/${a.evidenceId}`, "_blank", "noopener");
        return;
      default:
        if (pending) return;
        setStatus("");
        start(async () => {
          const r = await runAction(a);
          if (r.error) setStatus(r.error);
          else if (r.runId) setStatus(await tellExtension(extensionId, r.runId));
          else setStatus("Done.");
        });
    }
  };

  return (
    <div className="mx-auto flex min-h-full max-w-2xl flex-col px-6">
      {thread.length === 0 ? (
        <div className="flex flex-col items-center gap-6 pt-24 pb-6 text-center">
          <AgentAvatar icon={Sparkles} size="lg" label="Orchestrator" />
          <div>
            <h1 className="text-3xl font-semibold">What should we get done?</h1>
            <p className="mt-2 text-text-dim">Ask for a task. I find the right agent, or learn it with you.</p>
          </div>
        </div>
      ) : (
        <h1 className="sr-only">Orchestrator chat</h1>
      )}

      <div role="log" aria-label="Conversation" aria-live="polite" className="flex flex-1 flex-col gap-4 pt-6 pb-4">
        {thread.map((m) => (
          <div
            key={m.id}
            className={cn(
              m.role === "user" ? "self-end max-w-[85%] rounded-xl bg-surface-2 px-3 py-2" : "self-stretch",
            )}
          >
            <span className="sr-only">{m.role === "user" ? "You:" : "Orchestrator:"}</span>
            <ChatCard card={m.card} onAction={onAction} />
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={send}
        className="sticky bottom-0 mb-4 w-full rounded-xl border border-border-strong bg-surface p-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-purple-bright"
      >
        <label htmlFor="ask" className="sr-only">
          Message the Orchestrator
        </label>
        <textarea
          id="ask"
          rows={3}
          maxLength={400}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) send(e);
          }}
          aria-describedby="ask-hint"
          placeholder="Ask anything, for example: do GST registration for a client"
          className="w-full resize-none bg-transparent text-sm focus-visible:outline-none"
        />
        <div className="flex items-center justify-end gap-3">
          <p role="status" className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-text-dim">
            {pending ? (
              <>
                <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
                Working…
              </>
            ) : (
              status
            )}
          </p>
          <p id="ask-hint" className="sr-only">
            Enter sends. Shift and Enter adds a new line. Do not type PAN, Aadhaar, OTP or passwords.
          </p>
          <Button type="submit" variant="primary" size="icon" disabled={pending || !text.trim()} aria-label="Send">
            <ArrowUp aria-hidden />
          </Button>
        </div>
      </form>
    </div>
  );
}
