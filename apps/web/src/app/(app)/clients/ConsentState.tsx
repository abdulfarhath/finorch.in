import { Ban, CircleAlert, CircleCheck } from "lucide-react";

export type ConsentStatus = "recorded" | "missing" | "restricted";

export const consentStatus = (hasConsent: boolean, restricted: boolean): ConsentStatus =>
  restricted ? "restricted" : hasConsent ? "recorded" : "missing";

const LOOK = {
  recorded: { icon: CircleCheck, word: "Consent recorded", cls: "text-green" },
  missing: { icon: CircleAlert, word: "No consent", cls: "text-amber" },
  restricted: { icon: Ban, word: "Restricted", cls: "text-red" },
} as const;

/** Consent state as icon + word + colour (docs/09 U3). */
export function ConsentState({ status }: { status: ConsentStatus }) {
  const { icon: Icon, word, cls } = LOOK[status];
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm ${cls}`}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {word}
    </span>
  );
}
