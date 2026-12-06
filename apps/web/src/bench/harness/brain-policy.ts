/**
 * CORE2-0 bench: the scripted brain (`brain_reply`, purpose chat) and the other small-model helpers the owner's flows
 * call: the router (`show_card`), "answer from the order" (`order_values`), recipe tidy (`recipe_tidy`), the chat
 * summary (`chat_summary`), the site resolver (`order_site`) and replay repair (`act`, resolver.md). Each answers from
 * the request text only (the <message>, <state>, <order>, <user> blocks the prompt holds).
 *
 * The brain plays a good model with CORE2-2's tool: ONE intent from the allowed list it reads in the tool schema
 * (`intentsOf`): an order -> new_order with a value-free plan; the owner's words go to the intent a careful model would
 * pick ("its done" -> confirm_done, "type it again" -> retry_step). An intent outside the list is never picked: the
 * words are then a question (talk only).
 */
import type { ModelRequest, Policy } from "./model";
import { sectionOf, tagOf } from "./model";

/** The owner's orders this bench knows, with the value each order gives (the order grammar of the scripted model). */
export const ORDERS: { re: RegExp; values: (m: RegExpExecArray) => Record<string, string>; plan: string[] }[] = [
  {
    re: /^(?:message|text|send)\s+(\S+)\s+(?:saying|that|with)\s+(.+?)(?:\s+on\s+whatsapp)?$/i,
    values: (m) => ({ contact: m[1]!, message: m[2]! }),
    plan: ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"],
  },
  {
    re: /^send\s+(.+?)\s+to\s+(\S+)(?:\s+on\s+whatsapp)?$/i,
    values: (m) => ({ contact: m[2]!, message: m[1]! }),
    plan: ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"],
  },
  {
    re: /^(?:message|text)\s+(\S+)\s+on\s+whatsapp$/i,
    values: (m) => ({ contact: m[1]! }),
    plan: ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"],
  },
  {
    re: /^play\s+(.+?)(?:\s+on\s+youtube)?$/i,
    values: (m) => ({ search_query: m[1]!, song: m[1]! }),
    plan: ["Open YouTube", "Search the song", "Play the video"],
  },
  {
    re: /^(register|apply|file)\b.*\b(portal|lite)\b.*$/i,
    values: () => ({}),
    plan: ["Open the portal", "Sign in", "Fill the steps", "Submit"],
  },
];

export const orderOf = (text: string) => {
  for (const o of ORDERS) {
    const m = o.re.exec(text.trim());
    if (m) return { ...o, got: o.values(m) };
  }
  return null;
};

/** The intents the brain may use now (the `intent` enum of its tool, after CORE2-2); [] = today's tool list. */
export function intentsOf(req: ModelRequest): string[] {
  const s = JSON.stringify(req.toolSchema ?? {});
  const m = /"intent":\{[^}]*"enum":\[([^\]]*)\]/.exec(s);
  return m ? (JSON.parse(`[${m[1]}]`) as string[]) : [];
}

export type BrainWords = (msg: string, state: string, req: ModelRequest) => unknown | null;

/** The intent a careful model gives the owner's words (args too), before the allowed-list check. */
function wordsIntent(msg: string): Record<string, unknown> {
  const o = orderOf(msg);
  if (o) return { intent: "new_order", order: msg };
  if (/^(its done|it's done|ok sorted|sorted|done|did it|i pressed send|logged in|paid)\b/i.test(msg)) return { intent: "confirm_done" };
  if (/^(type it again|try again)\b/i.test(msg)) return { intent: "retry_step" };
  if (/^(yes|send it)\b/i.test(msg)) return { intent: "approve" };
  if (/^no\b/i.test(msg)) return { intent: "decline" };
  if (/^(always|never|remember)\b/i.test(msg)) return { intent: "rule", rule: msg };
  if (/^(stop|cancel)\b/i.test(msg)) return { intent: "stop" };
  if (/^(wait|pause)\b/i.test(msg)) return { intent: "pause" };
  if (/^(go on|resume|continue)\b/i.test(msg)) return { intent: "resume" };
  if (/^(first|meanwhile)\b/i.test(msg)) return { intent: "side_task", order: msg.replace(/^(first|meanwhile)\s+/i, "") };
  return { intent: "question" };
}

const REPLIES: Record<string, string> = {
  new_order: "OK, I start now.", confirm_done: "OK, I check the page.", retry_step: "I do it again.", approve: "OK, I click it.",
  decline: "OK, I do not click it.", rule: "I keep that as a rule.", stop: "I stop the task.", pause: "I pause the task.",
  resume: "I go on.", side_task: "OK, I do that first.", question: "I am on your task. Here is where it is.",
};

/** A brain_reply with this intent, or `question` when the tool's list does not allow it. */
export function intentReply(req: ModelRequest, intent: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const allowed = intentsOf(req);
  const pick = allowed.length && !allowed.includes(String(intent.intent)) ? { intent: "question" } : intent;
  return { reply: REPLIES[String(pick.intent)] ?? "OK.", intent: pick, tools: [], ...extra };
}

/** The default brain. `words` (scenario) may answer a message first. */
export function brainPolicy(words?: BrainWords): Policy {
  return (req) => {
    const msg = tagOf(req.text, "message");
    const state = tagOf(req.text, "state");
    const event = tagOf(req.text, "event");
    if (msg === "(none)" || !msg) return { reply: event && event !== "(none)" ? "Here is where the task is." : "OK.", intent: { intent: "question" }, tools: [] };
    const own = words?.(msg, state, req);
    if (own) return own;
    const intent = wordsIntent(msg);
    const o = orderOf(msg);
    return intentReply(req, intent, o && intent.intent === "new_order" ? { steps: o.plan } : {});
  };
}

/** The router: an order the keywords do not place -> a learning start under the agent whose keyword the order holds. */
export const routePolicy: Policy = (req) => {
  const order = tagOf(req.text, "user");
  const agents = sectionOf(req.user, "Agents and sub-agents");
  let agentId: string | undefined;
  for (const line of agents.split("\n")) {
    const m = /^- agent id=(\S+) name="([^"]*)" keywords: (.*)$/.exec(line.trim());
    if (!m) continue;
    const kws = (m[3]!.match(/"([^"]*)"/g) ?? []).map((k) => k.slice(1, -1).toLowerCase());
    if (kws.some((k) => k && new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(order))) { agentId = m[1]; break; }
  }
  return { t: "teach", v: 1, data: { taskText: order.slice(0, 200), ...(agentId ? { agentId } : {}) } };
};

/** "Answer from the order": an exact quote per asked name, from the order grammar. */
export const orderValuesPolicy: Policy = (req) => {
  const order = tagOf(req.text, "order");
  const o = orderOf(order);
  const names = [...sectionOf(req.user, "Values").matchAll(/(session\.[a-z0-9_]+)/g), ...req.user.matchAll(/"name":"(session\.[a-z0-9_]+)"/g)]
    .map((m) => m[1]!);
  const asked = [...new Set(names.length ? names : [...req.user.matchAll(/(session\.[a-z0-9_]+)/g)].map((m) => m[1]!))];
  const pick = (name: string): string | null => {
    if (!o) return null;
    const n = name.replace(/^session\./, "");
    for (const [k, v] of Object.entries(o.got)) if (n === k || n.includes(k) || k.includes(n)) return v;
    if (/contact|recipient|name|person|search/.test(n) && o.got.contact) return o.got.contact;
    if (/message|text|msg/.test(n) && o.got.message) return o.got.message;
    if (/query|song|video|search|title/.test(n) && o.got.search_query) return o.got.search_query;
    return null;
  };
  return { answers: asked.map((name) => ({ name, quote: pick(name) })) };
};

/** Tidy: keeps the step names, merges nothing. */
export const tidyPolicy: Policy = (req) => {
  const steps = JSON.parse(tagOf(req.text, "steps") || sectionOf(req.user, "Steps") || "[]") as { id: string; intent: string }[];
  const name = (orderOf(tagOf(req.text, "goal"))?.plan[0] ?? "saved task").toLowerCase();
  return {
    name: name.slice(0, 40),
    steps: steps.map((s) => ({ id: s.id, intent: s.intent.slice(0, 60), idempotent: false })),
    merge: [],
    keywords: ["bench", "task", "saved"],
  };
};

export const summaryPolicy: Policy = () => ({ summary: "The user gave orders in this chat." });

export const orderSitePolicy: Policy = (req) => {
  const order = tagOf(req.text, "order").toLowerCase();
  const url = /whatsapp/.test(order) ? "https://whatsapp.test/" : /youtube/.test(order) ? "https://youtube.test/" : /portal|lite/.test(order) ? "https://portal.test/lite/login" : null;
  return url ? { sites: [{ name: new URL(url).hostname, url, sure: true }] } : { sites: [] };
};

/**
 * Replay repair (resolver.md, tool `act`): a careful small model. It matches the step's target role and labels on
 * the page table; with no kept label it takes the ONE element tagged with a value name ([session.x]); two equal
 * matches or none -> BLOCKED (rule 8).
 */
export const resolverPolicy: Policy = (req) => {
  const stepText = sectionOf(req.user, "Current step");
  const at = stepText.indexOf("{");
  const step = at >= 0 ? (JSON.parse(stepText.slice(at, stepText.lastIndexOf("}") + 1)) as {
    op?: string; intent?: string; value?: string; target?: { role?: string; label?: string[] };
  }) : {};
  const page = tagOf(req.text, "page");
  const rows = page.split("\n").map((l) => /^\[(\d+)\] (\w+)(?: ("(?:[^"\\]|\\.)*"))?/.exec(l.trim())).filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ id: Number(m[1]), role: m[2]!, label: m[3] ? (JSON.parse(m[3]) as string) : undefined }));
  const role = step.target?.role;
  const labels = (step.target?.label ?? []).map((l) => l.toLowerCase());
  const same = rows.filter((r) => (!role || r.role === role) && r.label !== undefined && labels.includes(r.label.toLowerCase()));
  const tagged = rows.filter((r) => (!role || r.role === role) && /\[session\.[a-z0-9_]+\]/.test(r.label ?? "") && !/\(ad\)/i.test(r.label ?? ""));
  const hits = same.length ? same : tagged;
  const op = step.op ?? "CLICK";
  if (hits.length !== 1) return { op: "BLOCKED", reason: hits.length ? "two elements match equally" : "no element matches" };
  return { op, target_id: hits[0]!.id, ...(op === "TYPE" || op === "SELECT" ? { bind: step.value } : {}), reason: `matched ${hits[0]!.label ?? role}`.slice(0, 120) };
};
