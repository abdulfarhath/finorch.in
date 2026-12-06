"use client";
/**
 * CORE2-6 live state (D-live1): which FINORCH build runs, small and muted, plus ONE line when the server now runs a
 * newer build than this page loaded with ("A newer FINORCH is running. [reload]"). Self-contained: mounted with one
 * line (<BuildBadge />), so the shell redesign can move it. Polls GET /api/build every 60 s and when the window gets
 * focus. The page's build = the first answer it gets after load. Dev: the title says when the server must restart.
 */
import { useEffect, useRef, useState } from "react";
import { BUILD_TERMS as W, type BuildInfo, zBuildInfo } from "@orchesh/shared";
import { buildView } from "@/lib/build-view";
import "./build-badge.css";

const POLL_MS = 60_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function BuildBadge() {
  const seen = useRef<string | null>(null);
  const [now, setNow] = useState<BuildInfo | null>(null);

  useEffect(() => {
    let alive = true;
    const check = async () => {
      const res = await fetch("/api/build", { cache: "no-store" }).catch(() => null);
      const body: unknown = res?.ok ? await res.json().catch(() => null) : null;
      const parsed = zBuildInfo.safeParse(body);
      // Server down or a bad answer: keep the last known state (not stale, no flicker).
      if (!alive || !parsed.success) return;
      seen.current ??= parsed.data.id;
      setNow(parsed.data);
    };
    const onFocus = () => void check();
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    void check();
    const timer = setInterval(() => void check(), POLL_MS);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const v = buildView(seen.current, now, time);
  if (!v) return null;
  return (
    <>
      <p className={`build-badge${v.restart ? " is-old" : ""}`} title={v.title}>
        <span>{v.label}</span>
        {v.restart && <span className="build-badge-old">{W.restartShort}</span>}
        <span className="sr-only">, {v.title}</span>
      </p>
      {v.stale && (
        <div className="build-stale" role="status">
          <span>{W.newer}</span>
          <button type="button" className="btn btn--secondary btn--sm" onClick={() => window.location.reload()}>{W.reload}</button>
        </div>
      )}
    </>
  );
}
