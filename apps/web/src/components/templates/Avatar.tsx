// shortcut: placeholder until FX3.2 Avatar is merged — upgrade: re-export the real Avatar
// Replace this whole file with: export { Avatar } from "@/components/<path-to-real>/Avatar";
import type { AvatarRole, AvatarState, OfficerPalette } from "./shared-shim";

export type AvatarProps = {
  role: AvatarRole;
  who?: OfficerPalette;
  state?: AvatarState;
  size?: number;
};

/** Decorative only: the card text always names who it is, so the avatar is hidden from screen readers. */
export function Avatar({ role, who, state = "idle", size = 40 }: AvatarProps) {
  return (
    <span
      className="tpl-avatar"
      data-role={role}
      data-who={who}
      data-state={state}
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}
