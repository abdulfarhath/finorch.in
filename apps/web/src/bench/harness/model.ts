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
  /** The first user message only (the prompt's variables). */
  user: string;
  /** The schema error of a retry turn (empty on a first turn). */
  retry: string;
  /** The tool schema sent (the brain's intent list lives here after CORE2-2). */
  toolSchema: unknown;
  answer?: unknown;
}

type MessageCreateParamsNonStreaming = Parameters<ModelTransport>[0]["params"];
type Message = Awaited<ReturnType<ModelTransport>>;

/** A policy returns the tool input (checked by call() against the zod schema, as a real answer is). */
export type Policy = (req: ModelRequest) => unknown;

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

  private answer(purpose: AiPurpose, params: MessageCreateParamsNonStreaming): Message {
    const tool = params.tools?.[0] as { name: string; input_schema: unknown } | undefined;
    const name = tool?.name ?? "none";
    const system = typeof params.system === "string" ? params.system : (params.system ?? []).map((b) => b.text).join("\n");
    const msgs = params.messages.map((m) => blockText(m.content));
    const retry = params.messages.length > 1 ? msgs.slice(1).join("\n") : "";
    const req: ModelRequest = {
      n: this.log.length + 1, at: tick(), system, purpose, tool: name, text: [system, ...msgs].join("\n"), user: msgs[0] ?? "", retry, toolSchema: tool?.input_schema,
    };
    this.log.push(req);
    const p = this.policies.get(name);
    if (!p) throw new Error(`bench model: no policy for tool ${name} (purpose ${purpose})`);
    const input = p(req);
    req.answer = input;
    const inTok = Math.ceil(req.text.length / 4);
    const outTok = Math.ceil(JSON.stringify(input ?? {}).length / 4);
    return {
      id: `msg_bench_${req.n}`, type: "message", role: "assistant", model: params.model, container: null,
      content: [{ type: "tool_use", id: `toolu_bench_${req.n}`, name, input: input as Record<string, unknown> }],
      stop_reason: "tool_use", stop_sequence: null,
      usage: { input_tokens: inTok, output_tokens: outTok, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, server_tool_use: null, service_tier: null },
    } as unknown as Message;
  }
}
