// Loop 8.7 ghost cursor (SPEC-2 §1 g, from VCFO Suite `GhostCursor.tsx`): before each act the executor shows a
// small cursor that glides to the target's box in the run tab. The executor hands the overlay a message with the
// box only (no label, no value, no page text: R2/R3). No cursor over a gate control (R4) and none under reduced
// motion. The overlay lives in a closed shadow root, takes no pointer events and is hidden from screen readers.
import { z } from "zod";

export const zGhostMessage = z.strictObject({
  type: z.literal("ghost"),
  rect: z.strictObject({ x: z.int(), y: z.int(), w: z.int().min(1), h: z.int().min(1) }),
});
export type GhostMessage = z.infer<typeof zGhostMessage>;

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;

/** Pure: the message for a target box, or `null` when no cursor may be drawn. */
export function planGhost(box: Box, opts: { gate: boolean; reducedMotion: boolean }): GhostMessage | null {
  if (opts.gate || opts.reducedMotion) return null;
  const rect = { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) };
  const v = zGhostMessage.safeParse({ type: "ghost", rect });
  return v.success ? v.data : null;
}

const HIDE_MS = 1500;
let host: HTMLElement | undefined;
let cursor: HTMLElement | undefined;
let hideTimer: ReturnType<typeof setTimeout> | undefined;

// shortcut: the cursor's colours are copies of the extension hallmark.css tokens (--color-accent, --color-paper) for
// dark and light, because a page's shadow root cannot load the extension stylesheet — upgrade: list hallmark.css in
// web_accessible_resources and link it in the shadow root
const CSS = `
:host { all: initial; --color-accent: oklch(80% 0.15 62); --color-paper: oklch(12.5% 0.027 290); }
@media (prefers-color-scheme: light) { :host { --color-accent: oklch(50% 0.12 58); --color-paper: oklch(98.5% 0.005 290); } }
.c { position: fixed; left: 0; top: 0; z-index: 2147483647; pointer-events: none; opacity: 0;
  transition: transform 320ms cubic-bezier(.2,.8,.2,1), opacity 160ms ease-out; }
.c.on { opacity: 1; }
path { fill: var(--color-accent); stroke: var(--color-paper); stroke-width: 1.2; stroke-linejoin: round; }
`;

function mount(): HTMLElement {
  if (cursor?.isConnected) return cursor;
  host = document.createElement("orchesh-ghost");
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CSS;
  cursor = document.createElement("div");
  cursor.className = "c";
  cursor.innerHTML =
    '<svg width="14" height="16" viewBox="0 0 14 16"><path d="M1 1 L1 13 L4.5 9.8 L7 15 L9.2 14 L6.8 8.9 L12 8.6 Z"/></svg>';
  root.append(style, cursor);
  document.documentElement.append(host);
  return cursor;
}

export function hideGhost(): void {
  clearTimeout(hideTimer);
  cursor?.classList.remove("on");
}

/** Overlay: glide to the box centre, or hide when the plan says no cursor. */
export function showGhost(msg: GhostMessage | null): void {
  if (!msg) return hideGhost();
  const c = mount();
  const x = msg.rect.x + msg.rect.w / 2;
  const y = msg.rect.y + msg.rect.h / 2;
  c.style.transform = `translate(${x}px, ${y}px)`;
  c.classList.add("on");
  clearTimeout(hideTimer);
  hideTimer = setTimeout(hideGhost, HIDE_MS);
}

/** Executor hook: the cursor for `el`, or none when it is a gate or the user asked for less motion. */
export function ghostTo(el: Element, gate: boolean): void {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  showGhost(planGhost(el.getBoundingClientRect(), { gate, reducedMotion }));
}
