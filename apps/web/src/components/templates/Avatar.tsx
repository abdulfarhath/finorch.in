// Template-registry avatar: wraps the real Hallmark avatar (FX3.2). Decorative only: the card text
// always names who it is, so the image is hidden from screen readers.
import { Avatar as HallmarkAvatar } from "@/components/Avatar";
import type { AvatarRole, AvatarState, OfficerPalette } from "./shared-shim";

export type AvatarProps = {
  role: AvatarRole;
  who?: OfficerPalette;
  state?: AvatarState;
  size?: number;
};

export function Avatar({ role, who, state = "idle", size = 40 }: AvatarProps) {
  return <HallmarkAvatar role={role} who={who} state={state} size={size} decorative />;
}
