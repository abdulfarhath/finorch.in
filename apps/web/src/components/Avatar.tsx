/** @jsxRuntime automatic */
import type { AgentPalette, AvatarRole, AvatarState } from "@orchesh/shared";

/**
 * Avatar (SPEC-2 §3.1, avatar PLAN §1). Shape tells the level, colour tells the agent:
 * orchestrator = round visor mascot, no badge; agent = mascot + round badge in the agent's colour;
 * helper = mascot + slate square badge; subagent = flat circle in the agent's colour (a component, no file).
 * The mascots are the prebuilt SVGs in /public/avatars (fix-kit/design/avatars/mascot.py).
 * State lives in a StatusChip, not in the avatar. The eyes blink only while working; `mood` adds an idle
 * look or a thinking pulse. All motion is off under reduced motion; a subagent circle never moves.
 */
// shortcut: serve prebuilt mascot SVG files, not a TS port of mascot.py — upgrade: port mascot.py if avatars must be generated at runtime (new agent colours).
export type { AvatarRole, AvatarState };
export type AvatarWho = AgentPalette;
export type HelperName = "explorer" | "resolver" | "recipe-tidy" | "router";

export const AVATAR_WHO: readonly AgentPalette[] = ["gst", "shopping", "reports", "hr", "sand", "cyan"];
const HELPERS: readonly HelperName[] = ["explorer", "resolver", "recipe-tidy", "router"];

/** Map run/subagent status words to an avatar state (feeds the StatusChip). Unknown -> idle. */
export function avatarStateFor(status: string | null | undefined): AvatarState {
  switch (status) {
    case "running":
    case "training":
    case "replay":
    case "working":
      return "working";
    case "your_turn":
    case "needs_you":
    case "waiting":
    case "paused":
      return "waiting";
    case "failed":
    case "page_changed":
    case "blocked":
    case "error":
      return "blocked";
    case "done":
    case "completed":
      return "done";
    default:
      return "idle";
  }
}

/** Pick a palette for an agent by position (new agents take the next palette). */
export function avatarWhoFor(index: number): AgentPalette {
  return AVATAR_WHO[((index % AVATAR_WHO.length) + AVATAR_WHO.length) % AVATAR_WHO.length]!;
}

const helperOf = (glyph: string | undefined): HelperName =>
  (HELPERS as readonly string[]).includes(glyph ?? "") ? (glyph as HelperName) : "explorer";

export function avatarSrc(role: Exclude<AvatarRole, "subagent">, palette: AgentPalette = "gst", glyph?: string): string {
  if (role === "orchestrator") return "/avatars/orchestrator.svg";
  if (role === "helper") return `/avatars/helper-${helperOf(glyph)}.svg`;
  return `/avatars/agent-${palette}.svg`;
}

export type AvatarProps = {
  role: AvatarRole;
  /** The agent's colour (agent badge, subagent circle). */
  palette?: AgentPalette;
  /** Helper name for a helper; a short process symbol for a subagent without an acronym. */
  glyph?: string;
  /** Subagent circle text, e.g. GST, TDS, EPF. */
  acronym?: string;
  /** Eyes blink while true. */
  working?: boolean;
  /** Mascot motion (CSS, off under reduced motion): "idle" glances around, "thinking" pulses a ring. */
  mood?: "idle" | "thinking";
  /** The agent's name, for the alt text ("GST agent", "LUT subagent, GST agent"). */
  agent?: string;
  /** Pixels: 32 / 48 / 56 / 64 / 96 / 150 / 180. */
  size?: number;
  /** True when a visible text label sits next to it: hidden from screen readers. */
  decorative?: boolean;
  /** Override the generated alt text. */
  label?: string;
  className?: string;
};

function altFor(p: AvatarProps): string {
  const agent = p.agent ? `${p.agent} agent` : "agent";
  switch (p.role) {
    case "orchestrator":
      return "Orchesh";
    case "agent":
      return agent;
    case "helper":
      return `${helperOf(p.glyph)} helper`;
    case "subagent":
      return `${p.acronym ?? p.glyph ?? ""} subagent${p.agent ? `, ${agent}` : ""}`.trim();
  }
}

const cls = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export function Avatar(p: AvatarProps) {
  const { role, palette = "gst", glyph, working = false, mood, size = 48, decorative = false, className } = p;
  const alt = decorative ? "" : (p.label ?? altFor(p));
  if (role === "subagent") {
    return (
      <SubagentCircle palette={palette} acronym={p.acronym} glyph={glyph} size={size} label={alt} decorative={decorative} className={className} />
    );
  }
  return (
    <span className={cls("av", working && "av-blink", mood === "idle" && "av-look", mood === "thinking" && "av-think", className)} style={{ width: size, height: size }}>
      {/* plain <img>: static SVG, no optimisation needed */}
      <img
        src={avatarSrc(role, palette, glyph)}
        alt={alt}
        aria-hidden={decorative ? true : undefined}
        width={size}
        height={size}
      />
    </span>
  );
}

/** A subagent: flat circle in its agent's colour, holding an acronym or a short symbol. */
export function SubagentCircle({
  palette = "gst",
  acronym,
  glyph,
  size = 48,
  label,
  decorative = false,
  className,
}: {
  palette?: AgentPalette;
  acronym?: string;
  glyph?: string;
  size?: number;
  label?: string;
  decorative?: boolean;
  className?: string;
}) {
  const text = (acronym ?? glyph ?? "").slice(0, 4);
  return (
    <span
      className={cls("av-circle", className)}
      role={decorative ? undefined : "img"}
      aria-label={decorative ? undefined : (label ?? `${text} subagent`)}
      aria-hidden={decorative ? true : undefined}
      style={{ width: size, height: size, background: `var(--agent-${palette})`, fontSize: Math.max(9, Math.round(size * (text.length > 3 ? 0.24 : 0.3))) }}
    >
      {text || <StepGlyph size={Math.round(size * 0.5)} />}
    </span>
  );
}

/** Default symbol in a subagent circle with no acronym: a short list of steps (never a blank disc). */
function StepGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="-8 -8 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M-2 -5H6M-2 0H6M-2 5H6" />
      <path d="M-6.5 -5H-5.5M-6.5 0H-5.5M-6.5 5H-5.5" />
    </svg>
  );
}

const CHIP_WORD: Record<AvatarState, string> = {
  idle: "idle",
  working: "running",
  waiting: "waiting on you",
  blocked: "stuck",
  done: "done",
};

/** State as words + a dot ("1 running", "1 waiting on you"). Colour is never the only signal. */
export function StatusChip({ state, count, className }: { state: AvatarState; count?: number; className?: string }) {
  return (
    <span className={cls("status-chip", `is-${state}`, className)}>
      <span className="status-chip-dot" aria-hidden="true" />
      {count === undefined ? CHIP_WORD[state] : `${count} ${CHIP_WORD[state]}`}
    </span>
  );
}
