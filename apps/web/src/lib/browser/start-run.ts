/**
 * D-srv: the one start path for a run the chat (or the skill page) begins. Where the user chose the FINORCH browser
 * (`await getWhere() === "server"`) the server starts it (startServerRun); otherwise the extension does (tellExtension's start).
 * Browser code only; the two starters are injected so the choice is testable.
 */
import type { DispatchInput } from "@orchesh/shared";
import type { ExtStart } from "../tell-extension";
import type { Where } from "./where";

export type StartResult = { ok: boolean; said: string };
export interface Starters {
  where: () => Where | Promise<Where>;
  server: (s: { run_id: string; mode: string; start_url?: string; title?: string; who?: string }) => Promise<{ ok: boolean; error?: string }>;
  extension: (extensionId: string | null, s: ExtStart, pick?: DispatchInput) => Promise<StartResult>;
}

export async function startRun(d: Starters, extensionId: string | null, start: ExtStart, pick: DispatchInput | undefined, okSaid: string): Promise<StartResult> {
  // D-startcard1: the server's placement (runs.where) wins over this page's choice; it is never sent to the extension.
  const { where: placed, ...s } = start;
  if ((placed ?? (await d.where())) !== "server") return d.extension(extensionId, s, pick);
  const r = await d.server({ run_id: s.run_id, mode: s.mode, ...(s.start_url ? { start_url: s.start_url } : {}), ...(s.title ? { title: s.title } : {}), ...(s.who ? { who: s.who } : {}) });
  return { ok: r.ok, said: r.ok ? okSaid : (r.error ?? okSaid) };
}
