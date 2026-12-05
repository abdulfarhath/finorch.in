/** Hallmark line icons, copied from design/screens/Main.html. Decorative: the link text names the target. */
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
  newChat: <svg {...P}><path d="M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.4 2.6a2.1 2.1 0 0 1 3 3L12 15l-4 1 1-4z" /></svg>,
  settings: <svg {...P}><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></svg>,
} as const;

export function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="4.5" r="2" fill="currentColor" />
    </svg>
  );
}
