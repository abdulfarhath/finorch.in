"use client";

/**
 * D-srv: the centre pane of the run page. Server mode: a canvas that shows the FINORCH browser live (JPEG frames over
 * /api/browser/stream, one frame in flight, each acked) with [Take over] / [Give back]. Your clicks, keys, wheel and
 * paste go to the browser ONLY while you hold the takeover (the agent is paused first; the server drops input otherwise).
 * Local mode: "Running in your Chrome" plus the latest step screenshot if there is one, else the pane stays closed.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Hand, Undo2 } from "lucide-react";
import { BROWSER_TERMS as B } from "@orchesh/shared";
import { setWhere } from "@/lib/browser/where";

type Mode = "checking" | "local" | "server";
/** Why a per-run browser stopped (runs.browser_end) and what the pane says. */
const END_WORDS: Record<string, string> = { not_started: B.endNotStarted, idle_no_viewer: B.endIdle, wall_clock: B.endWallClock, host_lost: B.endLost, dsc_handback: B.endDsc };
type Msg = { t: "hello"; w: number; h: number; takeover: boolean; until?: number } | { t: "takeover"; on: boolean; until?: number } | { t: "frame"; seq: number; data: string; w: number; h: number } | { t: "end"; why: string };

const MODS = (e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean; metaKey: boolean }) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
const BUTTON = ["left", "middle", "right"] as const;

export function BrowserPane({ runId, live, lastShot, onMode }: { runId: string; live: boolean; lastShot: string | null; onMode?: (m: Mode) => void }) {
  const [mode, setMode] = useState<Mode>("checking");
  const [state, setState] = useState<"starting" | "connecting" | "live" | "ended" | "lost">("connecting");
  const [end, setEnd] = useState<string | null>(null);
  const [usingMine, setUsingMine] = useState(false);
  const [mine, setMine] = useState(false);
  const [until, setUntil] = useState<number | null>(null); // when the host gives the run back to the agent (the longest hold)
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, [until]);
  const [err, setErr] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  const sock = useRef<WebSocket | null>(null);
  const size = useRef({ w: 1280, h: 800 });
  const lastMove = useRef(0);

  const setM = useCallback((m: Mode) => { setMode(m); onMode?.(m); }, [onMode]);

  // Which mode is this run in? A token exists only for a server-browser run of this user.
  useEffect(() => {
    let off = false;
    void (async () => {
      const r = await fetch(`/api/browser/token?run=${runId}`, { cache: "no-store" }).catch(() => null);
      if (!off) setM(r?.ok ? "server" : "local");
    })();
    return () => { off = true; };
  }, [runId, setM]);

  // Server mode: connect, draw, ack. On a drop, reconnect with a fresh token while the run is live.
  useEffect(() => {
    if (mode !== "server") return;
    let off = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = async () => {
      if (off) return;
      setState("connecting");
      const t = await fetch(`/api/browser/token?run=${runId}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { token?: string; state?: string; end?: string } | null;
      if (off) return;
      // D-cloudrun3: a per-run browser comes up in up to 90 s; ask again without counting it as a failed try.
      if (t?.state === "starting") { setState("starting"); timer = setTimeout(() => void connect(), 3000); return; }
      if (!t?.token) { setEnd(t?.end ?? null); setState("ended"); return; }
      const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/browser/stream?token=${encodeURIComponent(t.token)}`);
      sock.current = ws;
      ws.onmessage = (ev) => {
        let m: Msg;
        try { m = JSON.parse(String(ev.data)) as Msg; } catch { return; }
        if (m.t === "hello") {
          size.current = { w: m.w, h: m.h }; setMine(m.takeover); setUntil(m.takeover && m.until ? m.until : null); setState("live"); tries = 0;
          ws.send(JSON.stringify({ k: "vis", on: document.visibilityState === "visible" })); // D-cloudrun5: no frames while the page is hidden
        }
        else if (m.t === "takeover") { setMine(m.on); setUntil(m.on && m.until ? m.until : null); }
        else if (m.t === "end") { off = true; setState("ended"); setMine(false); setUntil(null); }
        else if (m.t === "frame") {
          const c = canvas.current;
          const bytes = Uint8Array.from(atob(m.data), (ch) => ch.charCodeAt(0));
          void createImageBitmap(new Blob([bytes], { type: "image/jpeg" })).then((bmp) => {
            if (c) { c.width = m.w; c.height = m.h; c.getContext("2d")?.drawImage(bmp, 0, 0); }
            size.current = { w: m.w, h: m.h };
            bmp.close();
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ k: "ack", seq: m.seq }));
          }).catch(() => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ k: "ack", seq: m.seq })); });
        }
      };
      ws.onclose = () => {
        if (off || sock.current !== ws) return;
        if (++tries > 5) { setState("ended"); return; }
        setState("lost");
        timer = setTimeout(() => void connect(), Math.min(10_000, 1000 * tries));
      };
    };
    // D-cloudrun5 (G9): frames only while this page is visible; a hidden tab is also not someone watching (the 5 min idle rule).
    const vis = () => { if (sock.current?.readyState === WebSocket.OPEN) sock.current.send(JSON.stringify({ k: "vis", on: document.visibilityState === "visible" })); };
    document.addEventListener("visibilitychange", vis);
    void connect();
    return () => { off = true; clearTimeout(timer); document.removeEventListener("visibilitychange", vis); sock.current?.close(); sock.current = null; };
  }, [mode, runId]);

  const send = useCallback((m: object) => { if (sock.current?.readyState === WebSocket.OPEN) sock.current.send(JSON.stringify(m)); }, []);
  const at = (e: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.round(((e.clientX - r.left) / r.width) * size.current.w), y: Math.round(((e.clientY - r.top) / r.height) * size.current.h) };
  };

  const toggle = async () => {
    setErr("");
    const r = await fetch("/api/browser/takeover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId, on: !mine }) }).catch(() => null);
    const j = (await r?.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (r?.ok && j?.ok) { setMine(!mine); if (mine) setUntil(null); if (!mine) canvas.current?.focus(); } else setErr(j?.error ?? B.unavailable);
  };

  if (mode === "checking") return <section className="bpane is-quiet" aria-busy="true" />;
  if (mode === "local") {
    if (!lastShot) return null; // collapsed: nothing to show yet
    return (
      <section className="bpane" aria-label={B.runningLocal}>
        <p className="bpane__bar">{B.runningLocal}</p>
        {/* plain <img>: a private, no-store masked step screenshot from the app's own route */}
        <img className="bpane__shot" src={`/api/evidence/${lastShot}`} alt={B.stepShot} loading="lazy" decoding="async" />
      </section>
    );
  }

  const input = mine && state === "live";
  return (
    <section className="bpane" aria-label={B.live}>
      <div className="bpane__bar">
        <span className="bpane__status" role="status" aria-live="polite">
          {state === "starting" ? B.starting : state === "ended" && end && END_WORDS[end] ? END_WORDS[end] : state === "connecting" ? B.connecting : state === "lost" ? B.lost : state === "ended" ? B.ended : mine ? `${B.youHaveIt}${until ? ` · ${Math.max(1, Math.ceil((until - now) / 60_000))} ${B.minLeft}` : ""}` : B.agentHasIt}
        </span>
        {live && state !== "ended" && (
          <button type="button" className={`btn btn--sm tpl-btn ${mine ? "btn--primary" : "btn--ghost"}`} disabled={state !== "live"} onClick={() => void toggle()}>
            {mine ? <Undo2 aria-hidden size={14} /> : <Hand aria-hidden size={14} />}
            {mine ? B.giveBack : B.takeOver}
          </button>
        )}
      </div>
      {err && <p className="bpane__err" role="alert">{err}</p>}
      {state === "ended" && (end === "not_started" || end === "dsc_handback") && (
        usingMine
          ? <p className="bpane__bar" role="status">{B.usingMyChrome}</p>
          : <button type="button" className="btn btn--sm btn--primary" onClick={() => { setWhere("local"); setUsingMine(true); }}>{B.useMyChrome}</button>
      )}
      <canvas
        ref={canvas}
        className={`bpane__canvas${input ? " is-mine" : ""}`}
        width={1280}
        height={800}
        tabIndex={input ? 0 : -1}
        aria-label={B.canvasLabel}
        onMouseMove={(e) => { if (!input || Date.now() - lastMove.current < 30) return; lastMove.current = Date.now(); send({ k: "mouse", type: "move", ...at(e) }); }}
        onMouseDown={(e) => { if (input) { e.preventDefault(); canvas.current?.focus(); send({ k: "mouse", type: "down", ...at(e), button: BUTTON[e.button] ?? "left", clicks: e.detail || 1, mods: MODS(e) }); } }}
        onMouseUp={(e) => { if (input) send({ k: "mouse", type: "up", ...at(e), button: BUTTON[e.button] ?? "left", clicks: e.detail || 1, mods: MODS(e) }); }}
        onWheel={(e) => { if (input) send({ k: "wheel", ...at(e), dx: Math.round(e.deltaX), dy: Math.round(e.deltaY) }); }}
        onContextMenu={(e) => { if (input) e.preventDefault(); }}
        onKeyDown={(e) => {
          if (!input || (e.ctrlKey && e.key.toLowerCase() === "v")) return; // paste goes by the paste event below
          e.preventDefault();
          send({ k: "key", type: "down", key: e.key, code: e.code, mods: MODS(e), ...(e.key.length === 1 && !e.ctrlKey && !e.metaKey ? { text: e.key } : e.key === "Enter" ? { text: "\r" } : {}), vk: e.keyCode });
        }}
        onKeyUp={(e) => { if (input && !(e.ctrlKey && e.key.toLowerCase() === "v")) { e.preventDefault(); send({ k: "key", type: "up", key: e.key, code: e.code, mods: MODS(e), vk: e.keyCode }); } }}
        onPaste={(e) => { if (!input) return; e.preventDefault(); const text = e.clipboardData.getData("text/plain"); if (text) send({ k: "paste", text: text.slice(0, 10_000) }); }}
      />
    </section>
  );
}
