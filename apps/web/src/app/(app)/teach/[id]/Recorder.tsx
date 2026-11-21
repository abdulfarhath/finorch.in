"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleDot, FileText, Square } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { FormMessage } from "@/components/ui/field";
import { pollWhileUsed } from "@/lib/poll";
import { writeRecipe } from "../actions";

// Minimal typing for the page → extension call (externally_connectable, CONTRACT.md "Run start").
type Runtime = { sendMessage?: (id: string, msg: unknown, cb: (reply: unknown) => void) => void; lastError?: unknown };
const runtime = () => (globalThis as { chrome?: { runtime?: Runtime } }).chrome?.runtime;

const zReply = z.union([z.object({ ok: z.literal(true) }), z.object({ ok: z.literal(false), error: z.string() })]);

const ERRORS: Record<string, string> = {
  not_paired: "Pair the extension first (Settings → Devices).",
  busy: "A run or another Teach session is active in the extension. Finish it first.",
  no_page: "Open the portal in a tab the extension may use (allowed site), then try again.",
  failed: "The extension could not do this. Try again.",
  no_extension: "The Orchesh extension was not found in this browser.",
};

function send(extensionId: string, msg: unknown): Promise<string | null> {
  const rt = runtime();
  if (!rt?.sendMessage) return Promise.resolve("no_extension");
  return new Promise((resolve) => {
    rt.sendMessage!(extensionId, msg, (raw) => {
      if (rt.lastError) return resolve("no_extension");
      const r = zReply.safeParse(raw);
      resolve(!r.success ? "failed" : r.data.ok ? null : r.data.error);
    });
  });
}

/** Start / Stop the extension recorder, then write the recipe. While recording, the page re-reads its status. */
export function Recorder({ sessionId, extensionId, status }: { sessionId: string; extensionId: string | null; status: string }) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "starting" | "recording" | "stopping" | "writing">("idle");
  const [error, setError] = useState<string>();

  // The side panel can stop the recording too: pick up the uploaded trace.
  useEffect(() => {
    if (status !== "recording") return;
    return pollWhileUsed(() => router.refresh(), 5000);
  }, [status, router]);

  const write = async () => {
    setPhase("writing");
    setError(undefined);
    const r = await writeRecipe(sessionId);
    if (r.error) setError(r.error);
    setPhase("idle");
    router.refresh();
  };

  const start = async () => {
    if (!extensionId) return setError("EXTENSION_ORIGIN is not set on the server.");
    setError(undefined);
    setPhase("starting");
    const err = await send(extensionId, { t: "teach", session_id: sessionId });
    if (err) {
      setError(ERRORS[err] ?? ERRORS.failed);
      return setPhase("idle");
    }
    setPhase("recording");
  };

  const stop = async () => {
    if (!extensionId) return;
    setError(undefined);
    setPhase("stopping");
    const err = await send(extensionId, { t: "teach_stop", session_id: sessionId });
    if (err) {
      setError(ERRORS[err] ?? ERRORS.failed);
      return setPhase("recording");
    }
    await write();
  };

  if (status !== "recording") {
    return (
      <div className="flex flex-col gap-3">
        <div>
          <Button variant="primary" onClick={write} disabled={phase === "writing"}>
            <FileText aria-hidden />
            {phase === "writing" ? "Writing the recipe…" : status === "uploaded" ? "Write recipe" : "Write recipe again"}
          </Button>
        </div>
        <p className="text-xs text-text-dim">One AI call. Only page structure, labels and bind names are sent; never a value.</p>
        <FormMessage error={error} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm">
        Do the task once in the portal tab, gates included. You do login, captcha, OTP and every final submit yourself; they are recorded as gates only.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={start} disabled={phase !== "idle"}>
          <CircleDot aria-hidden />
          {phase === "starting" ? "Starting…" : phase === "idle" ? "Start recording" : "Recording"}
        </Button>
        <Button onClick={stop} disabled={phase !== "recording"}>
          <Square aria-hidden />
          {phase === "stopping" ? "Stopping…" : phase === "writing" ? "Writing the recipe…" : "Stop"}
        </Button>
      </div>
      <p aria-live="polite" className="text-sm text-text-dim">
        {phase === "recording" ? "Recording. Press Stop when the task is done." : phase === "writing" ? "Trace received. Writing the recipe…" : ""}
      </p>
      <FormMessage error={error} />
    </div>
  );
}
