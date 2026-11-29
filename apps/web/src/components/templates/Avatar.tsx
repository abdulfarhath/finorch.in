/** @jsxRuntime automatic */
// Template-registry avatar: wraps the real avatar (FX3.2, loop 6.3). Decorative only: the card text
// always names who it is, so the image is hidden from screen readers.
import { Avatar as HallmarkAvatar, type AvatarRole } from "../Avatar";
import type { AgentPalette } from "./shared-shim";

export type AvatarProps = {
  role: AvatarRole;
  palette?: AgentPalette;
  glyph?: string;
  acronym?: string;
  working?: boolean;
  size?: number;
};

export function Avatar({ size = 40, ...p }: AvatarProps) {
  return <HallmarkAvatar {...p} size={size} decorative />;
}
