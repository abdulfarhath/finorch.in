/**
 * D-sites: words users type for common apps, kept here with the site notes so the engine, the brain and the router hold
 * no app name. User vocabulary only (what a person types in an order), never a rule about how a site works.
 */

/**
 * D-rev20 (lib/intent-match.ts): app names an order may use WITHOUT a dot ("on <app>"). With the host words of every
 * saved skill they form the site vocabulary of the intent match.
 */
export const APP_NAME_WORDS: readonly string[] = [
  "whatsapp", "instagram", "youtube", "gmail", "facebook", "twitter", "linkedin", "telegram", "amazon", "flipkart",
  "myntra", "outlook", "google", "zoho", "tally", "swiggy", "zomato", "netflix", "spotify", "github",
];

/** The word a user says -> the host word of its site (the app's name is not a label of its host). */
export const APP_NAME_ALIAS: Readonly<Record<string, string>> = { gmail: "google", outlook: "live" };

/** App names people use as a verb for "send a message" ("<app> him hi"): an order with one asks to send. */
export const MESSAGE_APP_VERBS: readonly string[] = ["whatsapp"];

/** App names that stand for a phone number ("my <app> number", "<app> 98…"): a line with one names a phone. */
export const PHONE_APP_WORDS: readonly string[] = ["whatsapp"];
