"use client";
/**
 * List states (FX8.6, pre-cleanup-2026-12-06:archive/design-old/screens/States.html): loading, empty, error, offline, no api key.
 * Reuse these on every list page. Server pages pass plain props (`action` with an href); client pages may
 * pass `onRetry`. Avatars per plan/UI.md §3: Orchesh (empty, no key), a subagent (error, offline).
 */
import Link from "next/link";
import { STATE_TERMS as T } from "@orchesh/shared";
import { Avatar, type AvatarWho } from "@/components/Avatar";

export type StateAction = { label: string; href: string };

function ActionButton({ action, onClick, fallback }: { action?: StateAction; onClick?: () => void; fallback?: string }) {
  if (onClick) {
    return <button type="button" className="btn btn--secondary btn--sm" onClick={onClick}>{action?.label ?? fallback}</button>;
  }
  if (action) return <Link className="btn btn--secondary btn--sm" href={action.href}>{action.label}</Link>;
  return null;
}

/** Skeleton table while a list loads. `columns` are the visible column heads; without them only skeleton rows show. */
export function ListLoading({ columns, rows = 3, label = T.loading }: { columns?: string[]; rows?: number; label?: string }) {
  const widths = [120, 140, 90, 110, 80];
  const cells = columns?.length ?? 3;
  return (
    <div className="well tablebox" aria-busy="true">
      <table>
        <caption className="sr-only">{label}</caption>
        {columns && (
          <thead>
            <tr>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
        )}
        <tbody>
          {Array.from({ length: rows }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: cells }, (_, i) => (
                <td key={i}><span className="skel" style={{ width: widths[i % widths.length] }} aria-hidden="true" /></td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Nothing to show yet: one line of text and an optional next step. Orchesh shows it unless an agent (`who`) owns the list. */
export function ListEmpty({ text, action, who }: { text: string; action?: StateAction; who?: AvatarWho }) {
  return (
    <div className="well">
      <div className="empty">
        {who ? <Avatar role="agent" palette={who} size={64} decorative /> : <Avatar role="orchestrator" size={64} decorative />}
        <p className="muted">{text}</p>
        <ActionButton action={action} />
      </div>
    </div>
  );
}

/** The list did not load. `what` names the list ("Runs"); retry by link or by callback. */
export function ListError({
  what, text, action, onRetry, who = "gst",
}: { what: string; text?: string; action?: StateAction; onRetry?: () => void; who?: AvatarWho }) {
  return (
    <div className="well" role="alert">
      <div className="empty">
        <Avatar role="subagent" palette={who} size={64} decorative />
        <p className="errline">{text ?? T.error(what)}</p>
        <ActionButton action={action} onClick={onRetry} fallback={T.retry} />
      </div>
    </div>
  );
}

/** The browser is offline: data on screen may be old. */
export function ListOffline({ text = T.offline, action, onRetry, who = "gst" }: {
  text?: string; action?: StateAction; onRetry?: () => void; who?: AvatarWho;
}) {
  return (
    <div className="well" role="status">
      <div className="empty">
        <Avatar role="subagent" palette={who} size={64} decorative />
        <p className="muted">{text}</p>
        <ActionButton action={action} onClick={onRetry} fallback={T.retry} />
      </div>
    </div>
  );
}

/** No Anthropic key yet: orders need it, saved soldiers still replay. */
export function ListNoKey({ href = "/settings", text = T.noKey }: { href?: string; text?: string }) {
  return (
    <div className="well">
      <div className="empty">
        <Avatar role="orchestrator" size={64} decorative />
        <p className="muted">{text}</p>
        <ActionButton action={{ label: T.addKey, href }} />
      </div>
    </div>
  );
}
