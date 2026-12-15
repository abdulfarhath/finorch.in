/**
 * D-provider1: OpenAI Chat Completions (also OpenRouter and any OpenAI-compatible server). Pure mapping, no I/O:
 * Anthropic Messages params -> a Chat Completions body; a Chat Completions answer -> an Anthropic Message.
 * Tools become functions (the JSON schema as `parameters`); tool_use / tool_result become tool_calls / tool messages;
 * images become data URLs; thinking blocks and cache_control are dropped (not portable).
 */
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import type { AiProvider } from "@orchesh/shared";
import { MIN_OUTPUT_TOKENS } from "./limits.ts";

type Block = { type: string; [k: string]: unknown };
type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

/** The system prompt as one string (text blocks joined). */
export const systemText = (system: MessageCreateParamsNonStreaming["system"]): string =>
  typeof system === "string" ? system : (system ?? []).map((b) => b.text).join("\n\n");

/** A tool_result's content as text (its image blocks are not portable: a note says one was left out). */
export const toolResultText = (b: Block): string => {
  const c = b.content as string | Block[] | undefined;
  const text = typeof c === "string" ? c : (c ?? []).map((x) => (x.type === "text" ? String(x.text) : `[${x.type} left out]`)).join("\n");
  return b.is_error ? `Error: ${text}` : text;
};

const imageUrl = (b: Block): string | null => {
  const s = b.source as { type?: string; media_type?: string; data?: string; url?: string } | undefined;
  if (s?.type === "base64" && s.media_type && s.data) return `data:${s.media_type};base64,${s.data}`;
  if (s?.type === "url" && s.url) return s.url;
  return null;
};

function chatMessages(m: { role: "user" | "assistant"; content: string | Block[] }): ChatMessage[] {
  if (typeof m.content === "string") return [m.role === "user" ? { role: "user", content: m.content } : { role: "assistant", content: m.content }];
  if (m.role === "assistant") {
    const text = m.content.filter((b) => b.type === "text").map((b) => String(b.text)).join("\n");
    const calls: ToolCall[] = m.content.filter((b) => b.type === "tool_use")
      .map((b) => ({ id: String(b.id), type: "function", function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
    return [{ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) }];
  }
  // A user turn: tool results first (they must follow the assistant's tool_calls), then the rest as one user message.
  const out: ChatMessage[] = m.content.filter((b) => b.type === "tool_result")
    .map((b) => ({ role: "tool", tool_call_id: String(b.tool_use_id), content: toolResultText(b) }));
  const parts: Part[] = [];
  for (const b of m.content) {
    if (b.type === "text") parts.push({ type: "text", text: String(b.text) });
    else if (b.type === "image") {
      const url = imageUrl(b);
      if (url) parts.push({ type: "image_url", image_url: { url } });
    }
  }
  if (parts.length) out.push({ role: "user", content: parts.every((p) => p.type === "text") ? parts.map((p) => (p as { text: string }).text).join("\n\n") : parts });
  return out;
}

/** The Chat Completions request body for these params. */
export function toChatRequest(p: MessageCreateParamsNonStreaming, provider: Exclude<AiProvider, "anthropic" | "gemini">): Record<string, unknown> {
  const messages: ChatMessage[] = [];
  const sys = systemText(p.system);
  if (sys) messages.push({ role: "system", content: sys });
  for (const m of p.messages) messages.push(...chatMessages(m as never));
  const tools = (p.tools ?? []).filter((t): t is typeof t & { name: string; input_schema: object } => "input_schema" in t)
    .map((t) => ({ type: "function", function: { name: t.name, ...("description" in t && t.description ? { description: t.description } : {}), parameters: t.input_schema } }));
  const tc = p.tool_choice;
  const tool_choice = tc?.type === "tool" ? { type: "function", function: { name: tc.name } } : tc?.type === "any" ? "required" : tc?.type === "none" ? "none" : "auto";
  const max = Math.max(p.max_tokens, MIN_OUTPUT_TOKENS);
  return {
    model: p.model,
    messages,
    ...(tools.length ? { tools, tool_choice } : {}),
    // One tool call per answer (as disable_parallel_tool_use). A generic compatible server may not know the option.
    ...(tools.length && provider !== "openai_compat" ? { parallel_tool_calls: false } : {}),
    // OpenAI's reasoning models take only max_completion_tokens; OpenRouter and compatible servers know max_tokens.
    ...(provider === "openai" ? { max_completion_tokens: max } : { max_tokens: max }),
  };
}

const parseArgs = (raw: unknown): unknown => {
  if (raw && typeof raw === "object") return raw;
  try {
    return JSON.parse(String(raw ?? ""));
  } catch {
    return { invalid_json_arguments: true }; // fails the schema check: call() asks once more
  }
};

/** A Chat Completions answer as an Anthropic Message (text, tool_use blocks, stop reason, usage). */
export function fromChatResponse(body: unknown, model: string): Message {
  const b = (body ?? {}) as {
    id?: string;
    choices?: { finish_reason?: string; message?: { content?: string | null; tool_calls?: { id?: string; function?: { name?: string; arguments?: unknown } }[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } };
  };
  const choice = b.choices?.[0];
  const msg = choice?.message;
  const content: Block[] = [];
  if (typeof msg?.content === "string" && msg.content.trim()) content.push({ type: "text", text: msg.content });
  (msg?.tool_calls ?? []).forEach((c, i) => {
    if (c.function?.name) content.push({ type: "tool_use", id: c.id || `call_${i}`, name: c.function.name, input: parseArgs(c.function.arguments) });
  });
  const hasTool = content.some((x) => x.type === "tool_use");
  const fr = choice?.finish_reason;
  const stop = fr === "length" ? "max_tokens" : fr === "content_filter" ? "refusal" : hasTool ? "tool_use" : "end_turn";
  const prompt = b.usage?.prompt_tokens ?? 0;
  const cached = Math.min(b.usage?.prompt_tokens_details?.cached_tokens ?? 0, prompt);
  return {
    id: b.id ?? "chat", type: "message", role: "assistant", model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: prompt - cached, output_tokens: b.usage?.completion_tokens ?? 0, cache_read_input_tokens: cached, cache_creation_input_tokens: 0 },
  } as unknown as Message;
}
