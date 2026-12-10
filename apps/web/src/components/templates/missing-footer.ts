/**
 * D-choices R2: the line under a missing_data card says what happens with the answer, by the kind of question. A page
 * choice (every item a choice): FINORCH clicks the option the owner picks. Anything else (a secret, personal data, a
 * text): "Only you see it. The AI never does." (unchanged words).
 */
import { CHOICE_TERMS } from "@orchesh/shared";

export function missingFooter(items: readonly { type: string }[]): string {
  return items.length > 0 && items.every((i) => i.type === "choice") ? CHOICE_TERMS.footerChoice : CHOICE_TERMS.footerPrivate;
}
