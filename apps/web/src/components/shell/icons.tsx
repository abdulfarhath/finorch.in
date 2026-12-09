/** @jsxRuntime automatic */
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
  // D-165 chats: a speech bubble (as lucide MessageSquare)
  chats: <svg {...P}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>,
  // U4 previous chats: a clock with a back arrow (as lucide History)
  history: <svg {...P}><path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" /><path d="M3 3v5h5M12 7v5l4 2" /></svg>,
  // D-rev18 sign out: a door with an arrow (as lucide LogOut)
  signOut: <svg {...P}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>,
  // D-168 help: a question mark in a circle (as lucide CircleHelp)
  help: <svg {...P}><circle cx="12" cy="12" r="10" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></svg>,
  // D-156 connectors: a plug (as lucide Plug)
  connectors: <svg {...P}><path d="M12 22v-5M9 8V2M15 8V2" /><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8z" /></svg>,
  // #5 workflows: three linked steps (as lucide Workflow)
  workflows: <svg {...P}><rect width="8" height="8" x="3" y="3" rx="2" /><path d="M7 11v4a2 2 0 0 0 2 2h4" /><rect width="8" height="8" x="13" y="13" rx="2" /></svg>,
  library: <svg {...P}><path d="M4 5a1 1 0 0 1 1-1h4v16H5a1 1 0 0 1-1-1zM9 4h4v16H9zM14 5.5l3.9-1 3 14.6-3.9 1z" /></svg>,
  // M6 E1 / U4: "new chat" (a square with a pen, as lucide SquarePen)
  newChat: <svg {...P}><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>,
  // D-168 settings: a gear (as lucide Settings)
  settings: <svg {...P}><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></svg>,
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
