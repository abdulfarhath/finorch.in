/** @jsxRuntime automatic */
import { createElement, type ReactNode } from "react";
import { dispatchColour, dispatchLayout, dispatchShapes, dispatchStatus, type DispatchInput, type DispatchShape } from "@orchesh/shared";
import { avatarSrc } from "./Avatar";

/**
 * Dispatch animation (SPEC-2 §3.2, design `docs/avatar-refactor/design-canvas/Dispatch.dc.html`).
 * Plays once in about 1.5 s (CSS in hallmark.css, `.dd`). The final state is drawn by the SVG attributes
 * themselves, so reduced motion (CSS media query, or `reducedMotion`) shows it at once.
 * The shapes come from `dispatchShapes` (@orchesh/shared), which the side panel draws too (loop 7.3).
 * Ids and names only; one role="status" line.
 */
export type DispatchDiagramProps = DispatchInput & {
  /** Skip the animation and draw the final state (the CSS media query does the same). */
  reducedMotion?: boolean;
  className?: string;
};

/** SVG attribute name -> React prop name (only the ones the builder uses). */
const PROP: Record<string, string> = { class: "className", "text-anchor": "textAnchor" };

function draw(s: DispatchShape): ReactNode {
  const props: Record<string, string | number> = { key: s.key };
  for (const [k, v] of Object.entries(s.attrs)) props[PROP[k] ?? k] = v;
  return createElement(s.tag, props, s.text ?? s.children?.map(draw));
}

export function DispatchDiagram(p: DispatchDiagramProps) {
  const l = dispatchLayout(p);
  return (
    <div className={["dd", p.reducedMotion && "dd-still", p.className].filter(Boolean).join(" ")}>
      <svg viewBox={`0 0 ${l.width} ${l.height}`} aria-hidden="true" focusable="false">
        {dispatchShapes(p, (role, palette) => avatarSrc(role, palette)).map(draw)}
      </svg>
      <p className="dd-status" role="status">
        <span className="dd-dot" aria-hidden="true" style={{ background: dispatchColour(l.palette) }} />
        {dispatchStatus(p)}
      </p>
    </div>
  );
}
