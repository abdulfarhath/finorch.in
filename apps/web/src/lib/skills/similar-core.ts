/**
 * L1 (8 Dec 2026): "which saved skill means the same as this order?" Pure code, no DB, no network, no model.
 *
 * Method (measured on fixtures: see similar.fixtures.ts and the bench row accuracy table): words are folded to a
 * CONCEPT (msg / text / ping / send / bhejo -> `c:msg`; wa / whatsapp -> `c:whatsapp`), filler words (English and
 * Hinglish) are dropped, and the rest is kept as plain words. A text becomes a hashed vector: concepts weigh most,
 * plain words less, character trigrams of plain words least (a typo or a plural still overlaps). Cosine decides.
 * Everything runs inside our server (India data rule); nothing leaves the process.
 *
 * R2/R3: only LABELS go in: the skill's name, its sites and the step labels saved with it (templates such as
 * `{contact}`, never a value), and the order's own words (already PII-scanned when they entered the chat).
 */

export const DIMS = 384;
export const METHOD = "concept-trigram-v1";

/** Word -> concept. A concept is a meaning shared by many spellings (English, Hinglish, chat short forms). */
const CONCEPTS: Record<string, readonly string[]> = {
  msg: ["msg", "msgs", "message", "messages", "messaging", "text", "texts", "texting", "txt", "ping", "pinging", "dm", "sms", "chat", "chats", "chatting", "send", "sending", "sent", "bhejo", "bhej", "bhejna", "bhejdo", "bhejiye", "bhejiyo", "likho", "likh", "tell", "say", "saying", "write", "note", "reply", "inform", "convey", "bolo", "bol", "batao", "kaho"],
  whatsapp: ["wa", "whatsapp", "whatsap", "watsapp", "whatsup", "wp", "wapp"],
  mail: ["mail", "email", "e-mail", "gmail", "outlook", "compose", "inbox"],
  download: ["download", "downloads", "dl", "fetch", "pull", "nikalo", "nikal", "utaro", "get", "save", "export"],
  upload: ["upload", "attach", "attachment"],
  play: ["play", "plays", "bajao", "baja", "chalao", "chala", "listen", "stream", "put"],
  music: ["song", "songs", "music", "gaana", "gana", "track", "tune", "audio", "video", "videos", "youtube", "yt", "spotify"],
  search: ["search", "find", "look", "lookup", "dhundo", "dhoondo", "khojo", "locate"],
  pay: ["pay", "paying", "payment", "paid", "bharo", "bhar", "challan", "deposit", "remit", "tax"],
  file: ["file", "filing", "submit", "submission", "return", "returns", "bharna", "lodge"],
  login: ["login", "signin", "logon", "log"],
  buy: ["buy", "cart", "bag", "purchase", "shop", "shopping", "kharido", "add"],
  gst: ["gst", "gstr", "gstn", "gstin", "gstr1", "gstr-1", "itc", "gst.gov.in"],
  gst2b: ["2b", "gstr2b", "gstr-2b"],
  gst3b: ["3b", "gstr3b", "gstr-3b"],
  itr: ["itr", "incometax", "income", "26as", "ais", "tds", "form16"],
};
const WORD_TO_CONCEPT = new Map<string, string>();
for (const [c, words] of Object.entries(CONCEPTS)) for (const w of words) if (!WORD_TO_CONCEPT.has(w)) WORD_TO_CONCEPT.set(w, c);

/** Words that carry no task meaning (English and Hinglish glue). "hi" and names stay: they are plain words. */
const FILLER = new Set([
  "a", "an", "the", "to", "on", "in", "of", "for", "at", "by", "my", "me", "mine", "our", "and", "or", "please", "pls", "plz", "kindly", "can", "could", "you", "i", "we", "it", "is", "am", "are", "be", "now", "just", "that", "this", "with", "from", "up",
  "ko", "ka", "ki", "ke", "se", "par", "pe", "mein", "me", "mera", "meri", "mere", "karo", "kar", "do", "de", "dena", "dijiye", "kijiye", "zara", "ek", "aur", "bhi", "jara", "abhi", "wala", "wali", "hai", "hain", "tha", "thi", "ho",
  "type", "click", "press", "open", "step", "button", "field", "box", "page", "skill", "subagent", "agent", "session",
]);

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");

/** Tokens of a text after folding: `c:<concept>` for known meanings, the word itself otherwise; fillers are gone. */
export function tokens(text: string): string[] {
  const words = norm(text).replace(/\{[^}]*\}/g, " ").split(/[^a-z0-9.-]+/).map((w) => w.replace(/^[.-]+|[.-]+$/g, "")).filter(Boolean);
  const out: string[] = [];
  for (const w of words) {
    // "gstr-3b", "gst.gov.in", "web.whatsapp.com": a host or a dashed word is also read in its parts.
    const parts = /[.-]/.test(w) ? [w, ...w.split(/[.-]/)] : [w];
    for (const p of parts) {
      if (!p || FILLER.has(p) || p === "com" || p === "in" || p === "web" || p === "www" || p === "gov") continue;
      const c = WORD_TO_CONCEPT.get(p);
      if (c) { out.push(`c:${c}`); if (c === "whatsapp") out.push("c:msg"); } // naming WhatsApp already says "a chat message"
      else if (p.length > 1) out.push(p.replace(/s$/, "")); // a plural is the same word
    }
  }
  return out;
}

const fnv = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
};

/** The hashed vector of a text (L2-normalised; the zero vector for a text with no content). */
export function embed(text: string): number[] {
  const v = new Array<number>(DIMS).fill(0);
  const add = (f: string, w: number) => { v[fnv(f) % DIMS]! += w; };
  for (const t of tokens(text)) {
    if (t.startsWith("c:")) { add(t, 3); continue; }
    add(`w:${t}`, 1);
    const p = `^${t}$`;
    for (let i = 0; i + 3 <= p.length; i++) add(`g:${p.slice(i, i + 3)}`, 0.25);
  }
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n === 0 ? v : v.map((x) => x / n);
}

export const cosine = (a: readonly number[], b: readonly number[]) => {
  let s = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) s += a[i]! * b[i]!;
  return s;
};

/**
 * The text of a skill that is embedded: name, sites and step labels (templates). Labels only, never values.
 * `steps`: the recipe's steps (target labels and ops); only `target.label[0]` is read.
 */
export function skillDoc(s: { name: string; sites: readonly string[]; steps?: readonly { target?: { label: readonly string[] } | undefined; op?: string | undefined }[] }): string {
  const labels = (s.steps ?? []).map((x) => x.target?.label?.[0]).filter((l): l is string => !!l && !/^#/.test(l)).slice(0, 40);
  return [s.name, ...s.sites, ...labels].join(" . ");
}

/** The code's threshold: a skill at or above it is "likely the same meaning" (measured; see the fixtures table). */
export const LIKELY = 0.3;
/** The same-meaning bar at the end of a learning run (draft vs saved skill: both are skill docs, so a higher bar). */
export const SAME_SKILL = 0.55;

export interface Scored { id: string; score: number }

/** Scores `order` against skills' vectors; best first. */
export function rank(order: string, skills: readonly { id: string; vec: readonly number[] }[]): Scored[] {
  const o = embed(order);
  return skills.map((s) => ({ id: s.id, score: cosine(o, s.vec) })).sort((a, b) => b.score - a.score);
}
