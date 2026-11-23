/**
 * Government-portal switch as the rules page reads it (F-16). `fill` is the new value (the AI fills, the user still does
 * every gate and the submit). Today's engine reads `on` (lib/gov.ts govAutomationOn); both count as "automation allowed"
 * here until the engine worker's `fill` change lands. Anything else, including unset, keeps government hosts "you do it".
 */
// shortcut: the page reads the env itself instead of a shared helper — upgrade: import the engine's flag helper once it handles `fill`
export const govFillAllowed = () => {
  const v = process.env.ORCHESH_GOV_AUTOMATION;
  return v === "fill" || v === "on";
};
