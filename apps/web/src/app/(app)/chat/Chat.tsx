"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowUp, LoaderCircle, Sparkles } from "lucide-react";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ChatCard } from "@/components/cards/Card";
import type { OnAction } from "@/components/cards/actions";
import { Button } from "@/components/ui/button";
import type { ThreadMessage } from "@/lib/orchestrator-chat";
import { cn } from "@/lib/utils";
import { tellExtension } from "@/lib/tell-extension";
import { runAction, sendMessage } from "./actions";

/** Home chat: thread from the DB (server-rendered), input `#ask` (the `/` shortcut in TopBar focuses it). */
export function Chat({ thread, extensionId }: { thread: ThreadMessage[]; extensionId: string | null }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [status, setStatus] = useState("");
  const [pending, start] = useTransition();
  /** Hosts whose automatic terms check is running (POST /api/site-check); the input stays usable meanwhile. */
  const [checking, setChecking] = useState<string[]>([]);
  const endRef = useRef<HTMLDivElement>(null);

  // Braces: scrollIntoView returns a Promise in new Chrome, and an effect may only return a clean-up function.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread.length]);

  function send(e?: React.FormEvent) {
    e?.preventDefault();
    const t = text.trim();
    if (!t || pending) return;
    setStatus("");
    start(async () => {
      const r = await sendMessage(t);
      if (r.error) setStatus(r.error);
      else setText("");
      if (r.checking) void checkSites(r.checking);
    });
  }

  async function checkSites(hosts: string[]) {
    setChecking((c) => [...c, ...hosts]);
    try {
      const res = await fetch("/api/site-check", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hosts }),
        redirect: "error",
      });
      if (!res.ok) setStatus("The site check did not run. Try again, or use Settings → Check site terms.");
    } catch {
      setStatus("The site check did not run. Try again, or use Settings → Check site terms.");
    } finally {
      setChecking((c) => c.filter((h) => !hosts.includes(h)));
      router.refresh(); // the rule card (or the "not found" card) is in the thread now
    }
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
      case "check_site":
        return router.push(`/settings/rules?domain=${encodeURIComponent(a.domain)}`);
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
            ) : checking.length > 0 ? (
              <>
                <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin" />
                Reading the terms of {checking.join(", ")} (up to a minute). You can keep chatting.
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
      {/* Scroll target below the sticky composer, so the newest card (and its Start run button) ends above it. */}
      <div ref={endRef} />
    </div>
  );
}
