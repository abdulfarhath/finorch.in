// Template-registry avatar: wraps the real Hallmark avatar (FX3.2). Decorative only: the card text
// always names who it is, so the image is hidden from screen readers.
// The Hallmark avatar keeps its old role names until loop 6.3 rewrites it on ENUMS.avatarRole.
import { Avatar as HallmarkAvatar, type AvatarRole } from "@/components/Avatar";
import type { AgentPalette, AvatarState } from "./shared-shim";

export type AvatarProps = {
  role: AvatarRole;
  who?: AgentPalette;
  state?: AvatarState;
  size?: number;
};

export function Avatar({ role, who, state = "idle", size = 40 }: AvatarProps) {
  return <HallmarkAvatar role={role} who={who} state={state} size={size} decorative />;
}
