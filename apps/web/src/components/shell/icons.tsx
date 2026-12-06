/** Hallmark line icons, copied from pre-cleanup-2026-12-06:archive/design-old/screens/Main.html. Decorative: the link text names the target. */
const P = {
  width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.5,
  strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true,
} as const;

export const ICONS = {
  home: <svg {...P}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></svg>,
  agents: <svg {...P}><circle cx="9" cy="8" r="3" /><circle cx="17" cy="9" r="2.5" /><path d="M3 20a6 6 0 0 1 12 0M15 20a4 4 0 0 1 6-3.5" /></svg>,
  runs: <svg {...P}><circle cx="12" cy="12" r="9" /><path d="m10 8.5 5 3.5-5 3.5z" /></svg>,
  skills: <svg {...P}><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /></svg>,
  files: <svg {...P}><path d="M4 6a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" /></svg>,
  usage: <svg {...P}><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" /></svg>,
  // M6 E1: "new chat" (a square with a pen, as lucide SquarePen)
  yourTurn: <svg {...P}><path d="M6 9a6 6 0 1 1 12 0c0 5 2 7 2 7H4s2-2 2-7" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>,
  // D-156 connectors: a plug (as lucide Plug)
  connectors: <svg {...P}><path d="M12 22v-5M9 8V2M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z" /></svg>,
  library: <svg {...P}><path d="M4 5a1 1 0 0 1 1-1h4v16H5a1 1 0 0 1-1-1zM9 4h4v16H9zM14 5.5l3.9-1 3 14.6-3.9 1z" /></svg>,
  newChat: <svg {...P}><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>,
  settings: <svg {...P}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>,
} as const;

/** The FINORCH logo O (final logo, F-23), cut from docs/design/logo/final/finorch-logo.png. */
export function BrandMark({ size = 24 }: { size?: number }) {
  // plain <img>: a small static PNG, no optimisation needed
  return <img className="brand-mark" src="/brand/finorch-icon-48.png" width={size} height={size} alt="" aria-hidden="true" />;
}

/**
 * The full FINORCH wordmark (final logo, F-23): white letters on dark themes, charcoal letters on light. `tagline`
 * (F-24): the tagline as live text under it, right-aligned to the wordmark; the logo pixels are not changed.
 */
export function BrandWordmark({ height = 28, tagline }: { height?: number; tagline?: string }) {
  const w = Math.round((height * 873) / 120);
  const logo = (
    <span className="brand-logo" role="img" aria-label="FINORCH">
      <img className="on-dark" src="/brand/finorch-wordmark-on-dark.png" width={w} height={height} alt="" />
      <img className="on-light" src="/brand/finorch-wordmark-on-light.png" width={w} height={height} alt="" />
    </span>
  );
  if (!tagline) return logo;
  return (
    <span className="brand-lockup" style={{ width: w, ["--lockup-h" as string]: `${height}px` }}>
      {logo}
      <span className="brand-tagline">{tagline}</span>
    </span>
  );
}
