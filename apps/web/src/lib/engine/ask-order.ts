/**
 * Live run 9 (msg-send-l3, "<form site> text box send hi to asha rao asha.rao@example.com"): the order gave the person
 * (session.contact, role person) and the words to send (session.message, role message), both saved on the run before the
 * first step. On the Text Box page the explorer ASKed the owner for a new value "session.full_name" before it had typed
 * either, and the small order-values model did not map "asha rao" to that new name: the run waited on a "Full Name" card
 * for a value the order already gave. Once per asked name, such an ASK goes back to the explorer with the names of the
 * order's person / message values that no step has typed yet (names and roles only, never a value). The model decides
 * whether the box is for one of them (a recipient's name box takes the person; a box for the user's OWN name does not);
 * code never types a value for it. A second ASK for the same name goes to the owner as before.
 */
export type OrderRole = "person" | "message" | "other";

/** The order's person / message value names that no TYPE step of this run has used yet (the asked name left out). */
export function untypedOrderValues(
  roles: Readonly<Record<string, OrderRole>> | undefined,
  steps: readonly { op?: string; value?: string }[],
  asked: string,
): { name: string; role: "person" | "message" }[] {
  const typed = new Set(steps.filter((s) => s.op === "TYPE" && s.value?.startsWith("session.")).map((s) => s.value));
  return Object.entries(roles ?? {})
    .filter((e): e is [string, "person" | "message"] => (e[1] === "person" || e[1] === "message") && e[0] !== asked && !typed.has(e[0]))
    .map(([name, role]) => ({ name, role }))
    .slice(0, 4);
}

/** The note for the re-ask (kept under the 300-char lastError cut). */
export const ORDER_VALUES_UNTYPED_NOTE = (asked: string, left: readonly { name: string; role: "person" | "message" }[]) =>
  `You asked for ${asked}, but the order already gives ${left.map((v) => `${v.name} (${v.role === "person" ? "the person" : "the words to send"})`).join(", ")}, not typed yet. If that box is for one of them, TYPE that name; ASK only for a value the order does not give.`.slice(0, 300);

/**
 * Live run 11 (msg-send-l1, "... the message goes in the Current Address box. Send the message 'hi Asha, meeting at 5' ..."):
 * the order's words to send were saved under the page's own name (session.current_address, role message). The explorer then
 * ASKed for a new "session.message" for that box, was told once that the order gives session.current_address (above), and
 * ASKed again: the owner got a "Message" card for words the order already gave. An ASK for a name that only means "the
 * message" (message / msg / text / note, nothing else in it) takes the order's ONE untyped message value: code copies it to
 * the asked name (vault to vault, this run only), names and roles only. Two untyped message values, or none: not this rule.
 */
const MESSAGE_NAME = /^session\.(?:(?:chat|short|your|the)_)?(?:message|msg|text|note)(?:_(?:text|body))?$/;

export function orderMessageFor(
  roles: Readonly<Record<string, OrderRole>> | undefined,
  steps: readonly { op?: string; value?: string }[],
  asked: string,
): string | undefined {
  if (!MESSAGE_NAME.test(asked) || roles?.[asked]) return undefined;
  const typed = new Set(steps.filter((s) => s.op === "TYPE" && s.value?.startsWith("session.")).map((s) => s.value));
  const left = Object.entries(roles ?? {}).filter(([name, role]) => role === "message" && name !== asked && !typed.has(name));
  return left.length === 1 ? left[0]![0] : undefined;
}

/** The explorer's note once the copy is made (names only, under the 300-char lastError cut). */
export const ORDER_MESSAGE_COPIED_NOTE = (asked: string, from: string) =>
  `${asked} now holds the order's words to send (code copied ${from}, the order's message). TYPE ${asked} in the box for the message; never ask for it.`.slice(0, 300);

/**
 * Live run 13 (msg-send-l1, a false done): the run said done though the order's words to send never reached the message box.
 * The order's message values (role `message`, by name) none of which a saved TYPE step typed: DONE is refused while this is
 * non-empty. A code copy (orderMessageFor) that was typed counts for its source, so one typed message value is enough.
 */
export function messageNeverTyped(
  roles: Readonly<Record<string, OrderRole>> | undefined,
  steps: readonly { op?: string; value?: string }[],
): string[] {
  const msgs = Object.entries(roles ?? {}).filter(([, role]) => role === "message").map(([name]) => name);
  if (!msgs.length) return [];
  const typed = new Set(steps.filter((s) => s.op === "TYPE" && s.value?.startsWith("session.")).map((s) => s.value));
  return msgs.some((n) => typed.has(n)) ? [] : msgs.slice(0, 3);
}

/** The explorer's note for that refusal (names only, under the 300-char lastError cut). */
export const MESSAGE_NEVER_TYPED_NOTE = (intent: string, names: readonly string[]) =>
  `"${intent}": DONE refused, the order's words to send (${names.join(", ")}) were never typed. TYPE ${names[0]} in the message box, then send it.`.slice(0, 300);
