"use client";

/** D-fetchflow1, dev and test only: plays the fixture events into the real FetchFlow (see page.tsx). */
import { useEffect, useReducer, useState } from "react";
import type { FetchEvent } from "@orchesh/shared";
import { FetchFlow } from "@/components/chat/FetchFlow";
import { useReducedMotion } from "@/components/chat/fetch-flow-client";
import { DEMO_STATES, DEMO_T0, DEMO_TIMELINE, demoEventsUntil, type DemoState } from "@/lib/fetch-flow/demo.fixtures";
import { EMPTY_FLOW, flowFrom, flowReduce, type FlowState } from "@/lib/fetch-flow/state";

export function FetchFlowDemo({ state, play, theme }: { state: string; play: boolean; theme: "light" | "dark" }) {
  const still = (state in DEMO_STATES ? state : "done") as DemoState;
  const [flow, dispatch] = useReducer((s: FlowState, e: FetchEvent) => flowReduce(s, e), play ? EMPTY_FLOW : flowFrom(demoEventsUntil(DEMO_STATES[still])));
  const [now, setNow] = useState(play ? DEMO_T0 : DEMO_T0 + DEMO_STATES[still]);
  const reduce = useReducedMotion();
  useEffect(() => { document.documentElement.setAttribute("data-theme", theme); }, [theme]);
  useEffect(() => {
    if (!play) return;
    const t0 = Date.now();
    const timers = DEMO_TIMELINE.map((s) => setTimeout(() => dispatch(s.event), s.at));
    const clock = setInterval(() => setNow(DEMO_T0 + Date.now() - t0), 200);
    return () => { timers.forEach(clearTimeout); clearInterval(clock); };
  }, [play]);
  return (
    <main id="main" style={{ display: "flex", flex: 1, justifyContent: "flex-end", padding: 24, background: "var(--color-paper)", minHeight: "100dvh" }}>
      <aside className="live-panel" data-shot="panel" style={{ display: "flex", alignSelf: "flex-start" }} aria-label="Live run">
        <FetchFlow state={flow} now={now} motion={!reduce} onRetry={async () => null} />
      </aside>
    </main>
  );
}
