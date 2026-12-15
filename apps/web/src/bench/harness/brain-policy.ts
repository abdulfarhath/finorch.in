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
  // FIND: short and Hinglish ways to say the same send ("msg chinnu hi", "whatsapp pe chinnu ko hi bhejo"): a careful model reads the values.
  {
    re: /^msg\s+(\S+)\s+(.+)$/i,
    values: (m) => ({ contact: m[1]!, message: m[2]! }),
    plan: ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"],
  },
  {
    re: /^whatsapp pe\s+(\S+)\s+ko\s+(.+?)\s+bhejo$/i,
    values: (m) => ({ contact: m[1]!, message: m[2]! }),
    plan: ["Open WhatsApp", "Search the contact", "Open the chat", "Type the message", "Send it"],
  },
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
    // Feature #7: "pull the invoice table from the books site into Excel". The order gives no value.
    re: /^(?:pull|copy|export|download)\b.*\binvoices?\b.*$/i,
    values: () => ({}),
    plan: ["Open the invoices page", "Read the invoice table into a file"],
  },
  {
    // Run 3: "githb react repo how many stars": a fact the page shows, told to the owner. The order gives no value.
    re: /^.*\brepo\b.*\bstars\b.*$|^.*\bstars\b.*\brepo\b.*$/i,
    values: () => ({}),
    plan: ["Open the repo page", "Read the star count", "Tell you the number"],
  },
  {
    // Run 4: "who owes the most in the first table": the row with the highest Due, picked by code, told to the owner.
    re: /^.*\b(?:owes the most|highest due|sabse zyada due)\b.*$/i,
    values: () => ({}),
    plan: ["Open the tables page", "Read who owes the most", "Tell you the name"],
  },
  {
    // Run 4 (wiki-edit): "type FINORCH test 4821 in the sandbox editor but dont save". The order gives the text.
    re: /^.*?\btype\s+(.+?)\s+in the (?:sandbox|editor)\b.*$/i,
    values: (m) => ({ message: m[1]! }),
    plan: ["Open the sandbox editor", "Type the text", "Leave it unsaved"],
  },
  {
    // Run 4: "drag A onto B" on the drag-and-drop page. The order gives no value.
    re: /^.*\bdrag\b.*$/i,
    values: () => ({}),
    plan: ["Open the drag and drop page", "Drag A onto B"],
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

/**
 * An order's site and action as a careful model reads them: the site is named before the message body, or as the
 * order's last words after it ("... saying hi on whatsapp"); a site word inside the body ("saying check amazon") is not.
 */
export function readOrderText(text: string): { site: string; action: string } {
  const order = text.toLowerCase().trim();
  const head = order.split(/\s+(?:saying|that says|with the text)\s+|:/)[0]!;
  const where = `${head} ${/\s(?:on|in|via|using)\s+([\w.]+)\s*$/.exec(order)?.[1] ?? ""}`;
  const site = /\bbooks\b/.test(where) ? "books.test" : /\bwhatsapp\b/.test(where) ? "whatsapp.test" : /\byoutube\b/.test(where) ? "youtube.test"
    : /\b(portal|lite)\b/.test(where) ? "portal.test" : /\bsignal\b/.test(where) ? "signal.org" : "none";
  const action = /\b(e-?mail|mail)\b/.test(head) ? "send_email"
    : /\b(money|rupees|rs\.?|pay)\b/.test(head) ? "pay"
    : /^(play|watch|listen)\b/.test(head) ? "play"
    : /^(search|find|look up)\b/.test(head) ? "search"
    : /^(register|apply|file)\b/.test(head) ? "fill_form"
    : /^(pull|copy|export)\b/.test(head) ? "extract"
    : /^download\b/.test(head) ? "download"
    : /\bhow (?:many|much)\b/.test(head) ? "extract" // a fact the page shows, told to the owner (route-skill 1.8.0)
    : /\b(?:owes the most|highest due|sabse zyada due)\b/.test(head) ? "extract" // run 4: the row with the highest value, told to the owner
    : /\bsms\b/.test(head) ? "other"
    : /^(message|send|text|write|tell|ping)\b/.test(head) ? "send_message" : "other";
  return { site, action };
}

/**
 * D-rev28: `task_action` / `site` of the brain's tool, as a careful model fills them: an order gives its own action and
 * the site it names; advice or an answer for the open task ("search the name first", "the first one") gives the open
 * task's action (the <state>'s "Task of this chat") and no site.
 */
export function taskRead(msg: string, state: string): { task_action?: string; site?: string } {
  const own = readOrderText(msg);
  const advice = /\b(first|then|instead|before|after)\b/i.test(msg) && own.site === "none";
  if (own.action !== "other" && !advice) return { task_action: own.action, ...(own.site !== "none" ? { site: own.site } : {}) };
  const goal = /Task of this chat: (.*)/.exec(state)?.[1];
  const of = goal ? readOrderText(goal).action : "other";
  return { task_action: of, ...(own.site !== "none" ? { site: own.site } : {}) };
}

/** A brain_reply with this intent, or `question` when the tool's list does not allow it. */
export function intentReply(req: ModelRequest, intent: Record<string, unknown>, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const allowed = intentsOf(req);
  const pick = allowed.length && !allowed.includes(String(intent.intent)) ? { intent: "question" } : intent;
  const task = /task_action/.test(JSON.stringify(req.toolSchema ?? {})) ? taskRead(tagOf(req.text, "message"), tagOf(req.text, "state")) : {};
  return { reply: REPLIES[String(pick.intent)] ?? "OK.", intent: pick, tools: [], ...task, ...extra };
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
  // The scripted model also names each answer's role (the real prompt requires it).
  const roleOf = (name: string) => (/message|text|msg/.test(name) ? "message" : /contact|recipient|person|name/.test(name) ? "person" : "other");
  return { answers: asked.map((name) => ({ name, quote: pick(name), role: roleOf(name) })) };
};

/** CORE3-VALS "values up front": one proposal per value the order grammar gives (the same words the explorer scripts use). Only the WhatsApp names: the YouTube scripts name their own value (session.q / session.song / session.search_query) and two names for one text would hide the row from them. */
export const orderProposePolicy: Policy = (req) => {
  const o = orderOf(tagOf(req.text, "order"));
  const got = o?.got ?? {};
  const LABEL: Record<string, string> = { contact: "Contact", message: "Message" };
  const ROLE: Record<string, string> = { contact: "person", message: "message" };
  return {
    values: Object.entries(got).filter(([k]) => LABEL[k]).map(([k, v]) => ({ name: `session.${k}`, label: LABEL[k]!, quote: v, role: ROLE[k]! })),
  };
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
    facts: [],
  };
};

export const summaryPolicy: Policy = () => ({ summary: "The user gave orders in this chat." });

export const orderSitePolicy: Policy = (req) => {
  const order = tagOf(req.text, "order").toLowerCase();
  const url = /\b(?:pull|copy|export|download)\b.*\binvoice/i.test(order) ? "https://books.test/invoices" : /\brepo\b/.test(order) && /\bstars\b/.test(order) ? "https://books.test/facebook/react" : /\btables page\b/.test(order) ? "https://books.test/tables" : /\bdrag\b/.test(order) ? "https://books.test/drag_and_drop" : /whatsapp/.test(order) ? "https://whatsapp.test/" : /youtube/.test(order) ? "https://youtube.test/" : /portal|lite/.test(order) ? "https://portal.test/lite/login" : null;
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

/**
 * D-rev21: the known-skill router (route-skill.md, tool `route_skill`), answered the way a careful small model reads an
 * order: the site is where the task is done ("on whatsapp"), never a word inside the message body; the action is what
 * the order does (a chat message, an email, money, play, search, a form); a skill is picked only for the same action on
 * the same site. "send money to ravi", "write an email to ravi" and "send hi to ravi on signal" pick no skill.
 */
export const routeSkillPolicy: Policy = (req) => {
  // D-core2-2g: the order's site and action as a careful model reads them (readOrderText).
  const { site, action } = readOrderText(tagOf(req.text, "order"));
  const skills = tagOf(req.text, "skills").split("\n").map((l) => /^- id=(\S+) .* sites: ([^;]*); params: (.*)$/.exec(l.trim()))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => {
      const sites = m[2]!.split(",").map((x) => x.trim());
      const params = m[3]!;
      const kind = /session\.contact/.test(params) && /session\.message/.test(params) ? "send_message"
        : /session\.search_query|session\.song/.test(params) ? (sites.some((x) => /youtube/.test(x)) ? "play" : "search") : "fill_form";
      return { id: m[1]!, sites, kind };
    });
  // D-rev27: the prompt's rule 3, read literally: with no site named, the ONE skill of the same action on any site
  // (only while the prompt says so; an older prompt without the rule picks none).
  const anySite = /The order names no site: pick the ONE skill that does the same action, on any site\./.test(req.text);
  const pick = action === "other" ? undefined
    : skills.find((s) => s.kind === action && ((site === "none" && anySite) || s.sites.some((x) => x === site || x.endsWith(`.${site}`))));
  return { skill_id: pick?.id ?? "none", site, order_action: action, skill_action: pick?.kind ?? "other" };
};

/**
 * FIND (skill-describe.md, tool `skill_describe`): the description written at save, from LABELS only. This default says only what the
 * labels say (the skill's name), five plain ways, one in Hinglish. A scenario replaces it with `model.use({ skill_describe })`.
 */
export const skillDescribePolicy: Policy = (req) => {
  const skill = tagOf(req.text, "skill");
  const name = (/name: "([^"]*)"/.exec(skill)?.[1] ?? "a task").toLowerCase();
  return { description: `Does ${name} on the site it was learned on.`, examples: [`do ${name}`, `${name} please`, `run the ${name} task`, `${name} karo`, `can you do ${name} for me`] };
};
