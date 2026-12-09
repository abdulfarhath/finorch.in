/**
 * CORE2-0 bench: the scripted model behind seam S1 (`setModelTransport`, packages/ai-proxy/src/call.ts). call() still
 * does the caps, the PII scan, one ai_usage row per request (R11) and the schema check with its one retry; only the
 * HTTP request is answered here. Every request is logged (purpose, tool, the full text the model would read), so the
 * invariants can check that no value ever reached a model (I9) and that every request has its ai_usage row (I10).
 *
 * A policy per tool answers from the SAME text the model sees (tags such as <message>, <order>, <page>): never from
 * the bench's own knowledge of the page. Scenarios swap policies (a "bad model") with `model.use({...})`.
 */
import { setModelTransport, type ModelTransport } from "@orchesh/ai-proxy";
import { jpegSize } from "@/lib/ai/jpeg";
import { tick } from "./browser";
import type { AiPurpose } from "@orchesh/shared";

export interface ModelRequest {
  n: number;
  /** The bench clock when the request was made (browser.ts `tick`). */
  at: number;
  /** The system prompt (static text of the prompt file). */
  system: string;
  purpose: AiPurpose;
  tool: string;
  /** System + every message, as plain text (what the model reads). */
  text: string;
  /** The first user message only (the prompt's variables). Later turns of the explorer chat: `msgs`. */
  user: string;
  /** CORE3 B2: every message of the request as plain text, in order (the growing explorer conversation). */
  msgs: string[];
  /** The model the request named (bench-small / bench-large). */
  model: string;
  /** FAST-LEARN C7: the effort the request asked for (`output_config.effort`), if any. */
  effort?: string;
  /** Q6: screenshots the request carried (count) and their size in image tokens (ceil(w/28) * ceil(h/28): 28px patches, as lib/ai/shot.ts and platform.claude.com/docs/en/build-with-claude/vision count them). */
  images: number;
  /** Q6: the base64 PNGs themselves (bench only), to look at their pixels. */
  imageData: string[];
  imageTokens: number;
  /** The schema error of a retry turn (empty on a first turn). */
  retry: string;
  /** The tool schema sent (the brain's intent list lives here after CORE2-2). */
  toolSchema: unknown;
  answer?: unknown;
}

type MessageCreateParamsNonStreaming = Parameters<ModelTransport>[0]["params"];
type Message = Awaited<ReturnType<ModelTransport>>;

/** A policy returns the tool input (checked by call() against the zod schema, as a real answer is). */
export type Policy = (req: ModelRequest) => unknown | Promise<unknown>;

/** The text between the LAST `<tag>` and its `</tag>` in the request (the prompt's variable blocks). */
export function tagOf(text: string, tag: string): string {
  const end = text.lastIndexOf(`</${tag}>`);
  if (end < 0) return "";
  const start = text.lastIndexOf(`<${tag}>`, end);
  return start < 0 ? "" : text.slice(start + tag.length + 2, end).trim();
}

/** The text under a markdown heading `# <title>` up to the next `# ` heading. */
export function sectionOf(text: string, title: string): string {
  const i = text.lastIndexOf(`# ${title}\n`);
  if (i < 0) return "";
  const rest = text.slice(i + title.length + 3);
  const j = rest.search(/\n# [A-Z]/);
  return (j < 0 ? rest : rest.slice(0, j)).trim();
}

const blockText = (c: unknown): string => {
  if (typeof c === "string") return c;
  if (!Array.isArray(c)) return "";
  return c.map((b: { type?: string; text?: string; content?: unknown; input?: unknown }) =>
    b.type === "text" ? b.text ?? "" : b.type === "tool_result" ? blockText(b.content) : b.type === "tool_use" ? JSON.stringify(b.input) : "").join("\n");
};

export class ScriptedModel {
  readonly log: ModelRequest[] = [];
  private policies = new Map<string, Policy>();

  constructor(defaults: Record<string, Policy>) {
    for (const [k, v] of Object.entries(defaults)) this.policies.set(k, v);
  }

  /** Replaces policies by tool name (`explore_act`, `brain_reply`, `show_card`, `order_values`, `recipe_tidy`, `act`, ...). */
  use(p: Record<string, Policy>): void {
    for (const [k, v] of Object.entries(p)) this.policies.set(k, v);
  }

  policy(tool: string): Policy | undefined {
    return this.policies.get(tool);
  }

  install(): void {
    setModelTransport(async ({ purpose, params }) => this.answer(purpose, params));
  }

  uninstall(): void {
    setModelTransport(null);
  }

  byTool(tool: string): ModelRequest[] {
    return this.log.filter((r) => r.tool === tool);
  }

  /** The last request text per model: the prefix cache the fake API keeps (CORE3 B2). */
  private lastByModel = new Map<string, string>();

  /**
   * Prompt caching as the API does it, in characters / 4: the text up to the last `cache_control` block is the cached
   * prefix; the part shared with the previous request of the SAME model is a cache read, the rest of it a cache write;
   * what follows the last breakpoint is plain input. No breakpoint: all input.
   */
  private cacheUsage(params: MessageCreateParamsNonStreaming, tool: string) {
    type B = { cache_control?: unknown };
    const parts: { t: string; cc: boolean }[] = [];
    const add = (c: unknown) => {
      const bs = typeof c === "string" ? [{ type: "text", text: c } as unknown] : Array.isArray(c) ? c : [];
      for (const b of bs as (B & { type?: string; text?: string; content?: unknown; input?: unknown })[]) {
        const t = b.type === "text" ? b.text ?? "" : b.type === "tool_result" ? blockText(b.content) : b.type === "tool_use" ? JSON.stringify(b.input) : "";
        parts.push({ t, cc: !!b.cache_control });
      }
    };
    add(params.system);
    for (const m of params.messages) add(m.content);
    const full = parts.map((p) => p.t).join("\n");
    const last = parts.map((p) => p.cc).lastIndexOf(true);
    const prefix = last < 0 ? "" : parts.slice(0, last + 1).map((p) => p.t).join("\n");
    const key = `${params.model}:${tool}`;
    const prev = this.lastByModel.get(key) ?? "";
    this.lastByModel.set(key, full);
    let common = 0;
    while (common < prefix.length && common < prev.length && prefix[common] === prev[common]) common++;
    const tok = (n: number) => Math.ceil(n / 4);
    return { inTok: tok(full.length - prefix.length), readTok: tok(common), writeTok: tok(prefix.length - common) };
  }

  private async answer(purpose: AiPurpose, params: MessageCreateParamsNonStreaming): Promise<Message> {
    const tool = params.tools?.[0] as { name: string; input_schema: unknown } | undefined;
    const name = tool?.name ?? "none";
    const system = typeof params.system === "string" ? params.system : (params.system ?? []).map((b) => b.text).join("\n");
    const msgs = params.messages.map((m) => blockText(m.content));
    // A fix request of call() (schema error) is the last message; in the growing explorer chat later messages are plain turns.
    const retry = params.messages.length > 1 && /Invalid tool input|tool now with your answer/.test(msgs.at(-1) ?? "") ? msgs.slice(1).join("\n") : "";
    const imgs = params.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => (b as { type?: string }).type === "image") as { source: { data: string } }[];
    const imageTokens = imgs.reduce((n, b) => {
      const h = Buffer.from(b.source.data, "base64");
      const d = h.length >= 24 && h[0] === 0x89 ? { w: h.readUInt32BE(16), h: h.readUInt32BE(20) } : jpegSize(h); // a PNG header, else a JPEG's frame header (lean tab)
      return n + (d ? Math.ceil(d.w / 28) * Math.ceil(d.h / 28) : 0);
    }, 0);
    const req: ModelRequest = {
      images: imgs.length, imageTokens, imageData: imgs.map((b) => b.source.data),
      n: this.log.length + 1, at: tick(), system, purpose, tool: name, text: [system, ...msgs].join("\n"), user: msgs[0] ?? "", msgs, model: params.model, retry, toolSchema: tool?.input_schema,
      ...((params as { output_config?: { effort?: string } }).output_config?.effort ? { effort: (params as { output_config?: { effort?: string } }).output_config!.effort } : {}),
    };
    this.log.push(req);
    const p = this.policies.get(name);
    if (!p) throw new Error(`bench model: no policy for tool ${name} (purpose ${purpose})`);
    const input = await p(req); // fix7: a policy may be async (a bench waits for a site event before the answer)
    req.answer = input;
    const outTok = Math.ceil(JSON.stringify(input ?? {}).length / 4);
    const { inTok, readTok, writeTok } = this.cacheUsage(params, name);
    return {
      id: `msg_bench_${req.n}`, type: "message", role: "assistant", model: params.model, container: null,
      content: [{ type: "tool_use", id: `toolu_bench_${req.n}`, name, input: input as Record<string, unknown> }],
      stop_reason: "tool_use", stop_sequence: null,
      usage: { input_tokens: inTok + req.imageTokens, output_tokens: outTok, cache_read_input_tokens: readTok, cache_creation_input_tokens: writeTok, server_tool_use: null, service_tier: null },
    } as unknown as Message;
  }
}
