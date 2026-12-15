/**
 * D-provider1: Google Gemini generateContent (REST v1beta). Pure mapping, no I/O:
 * Anthropic Messages params -> a generateContent body; a generateContent answer -> an Anthropic Message.
 *
 * Tools become functionDeclarations with `parameters` in the documented OpenAPI subset (toGeminiSchema: $ref inlined,
 * const -> enum, type lists -> nullable / anyOf, unsupported keywords dropped). The zod mirror in call() still checks
 * the exact shape, and a failed answer gets the one fix retry as with Anthropic.
 *
 * Thought signatures: Gemini requires a functionCall part's `thoughtSignature` to be sent back in later turns. Our
 * history is Anthropic-shaped, so the signature (and Gemini's own call id) ride inside the tool_use id: "gm_" + base64url
 * JSON. Nothing else in FINORCH reads a tool_use id but to pair a tool_result with its call.
 */
import type { Message, MessageCreateParamsNonStreaming } from "@anthropic-ai/sdk/resources/messages";
import { MIN_OUTPUT_TOKENS } from "./limits.ts";
import { systemText, toolResultText } from "./openai.ts";

type Block = { type: string; [k: string]: unknown };
type Json = Record<string, unknown>;

/** tool_use id <-> Gemini call id + thought signature. */
export const encodeCallId = (id: string | undefined, sig: string | undefined, n: number): string =>
  id || sig ? `gm_${Buffer.from(JSON.stringify({ i: id, s: sig })).toString("base64url")}` : `gm_call_${n}`;
export const decodeCallId = (toolUseId: string): { id?: string; sig?: string } => {
  if (!toolUseId.startsWith("gm_") || toolUseId.startsWith("gm_call_")) return {};
  try {
    const v = JSON.parse(Buffer.from(toolUseId.slice(3), "base64url").toString("utf8")) as { i?: unknown; s?: unknown };
    return { ...(typeof v.i === "string" ? { id: v.i } : {}), ...(typeof v.s === "string" ? { sig: v.s } : {}) };
  } catch {
    return {};
  }
};

const TYPES = new Set(["string", "number", "integer", "boolean", "array", "object"]);

// shortcut: tool schemas go to Gemini in its documented OpenAPI subset (if/then, pattern, lengths, non-string enums dropped; zod still checks the answer) — upgrade: send the exact JSON schema once a full-JSON-Schema field for function declarations is confirmed in Gemini's REST reference
/**
 * A JSON schema in Gemini's Schema subset: type (upper case), description, nullable, enum (strings), properties,
 * required, items, anyOf, minItems / maxItems, minimum / maximum, format (enum / date-time only).
 */
export function toGeminiSchema(schema: unknown, defs?: Json, depth = 0): Json {
  const s = (schema && typeof schema === "object" ? schema : {}) as Json;
  const root = defs ?? { ...((s.definitions as Json) ?? {}), ...((s.$defs as Json) ?? {}) };
  if (depth > 12) return { type: "STRING", description: "nested value (JSON)" };
  if (typeof s.$ref === "string") {
    const target = root[s.$ref.replace(/^#\/(definitions|\$defs)\//, "")];
    const inner = toGeminiSchema(target ?? {}, root, depth + 1);
    return typeof s.description === "string" ? { ...inner, description: s.description } : inner;
  }
  const out: Json = {};
  const notes: string[] = [];
  if (typeof s.description === "string") notes.push(s.description);
  let types = (Array.isArray(s.type) ? s.type : s.type === undefined ? [] : [s.type]).map(String);
  if (types.includes("null")) {
    out.nullable = true;
    types = types.filter((t) => t !== "null");
  }
  const alts = (Array.isArray(s.anyOf) ? s.anyOf : Array.isArray(s.oneOf) ? s.oneOf : null) as unknown[] | null;
  if ("const" in s) {
    if (typeof s.const === "string") {
      out.type = "STRING";
      out.format = "enum";
      out.enum = [s.const];
    } else {
      notes.push(`must be ${JSON.stringify(s.const)}`);
      if (types.length === 0) types = [typeof s.const === "number" ? "number" : typeof s.const === "boolean" ? "boolean" : "string"];
    }
  }
  if (!out.type && types.length === 1 && TYPES.has(types[0]!)) out.type = types[0]!.toUpperCase();
  else if (!out.type && types.length > 1) out.anyOf = types.filter((t) => TYPES.has(t)).map((t) => ({ type: t.toUpperCase() }));
  if (alts && !out.anyOf) {
    const nonNull = alts.filter((a) => !(a && typeof a === "object" && (a as Json).type === "null"));
    if (nonNull.length < alts.length) out.nullable = true;
    if (nonNull.length === 1) Object.assign(out, toGeminiSchema(nonNull[0], root, depth + 1), out.nullable ? { nullable: true } : {});
    else if (nonNull.length > 1) out.anyOf = nonNull.map((a) => toGeminiSchema(a, root, depth + 1));
  }
  if (Array.isArray(s.enum) && !out.enum) {
    if (s.enum.every((v) => typeof v === "string")) {
      out.type ??= "STRING";
      out.format = "enum";
      out.enum = s.enum;
    } else notes.push(`one of ${JSON.stringify(s.enum)}`);
  }
  if (s.properties && typeof s.properties === "object") {
    out.type ??= "OBJECT";
    const props = Object.entries(s.properties as Json).map(([k, v]) => [k, toGeminiSchema(v, root, depth + 1)] as const);
    if (props.length) out.properties = Object.fromEntries(props);
    if (Array.isArray(s.required)) {
      const req = s.required.filter((k): k is string => typeof k === "string" && k in (s.properties as Json));
      if (req.length) out.required = req;
    }
  }
  if (s.items && typeof s.items === "object") {
    out.type ??= "ARRAY";
    out.items = toGeminiSchema(s.items, root, depth + 1);
  }
  if (out.type === "ARRAY" && !out.items) out.items = { type: "STRING" };
  for (const k of ["minItems", "maxItems", "minimum", "maximum"] as const) if (typeof s[k] === "number") out[k] = s[k];
  if (typeof s.format === "string" && s.format === "date-time") out.format = s.format;
  // An OBJECT without properties is refused by Gemini; such a value travels as JSON text.
  if (out.type === "OBJECT" && !out.properties) {
    out.type = "STRING";
    notes.push("a JSON object, written as text");
  }
  if (!out.type && !out.anyOf) out.type = "STRING";
  if (notes.length) out.description = notes.join(" ");
  return out;
}

const PART_OF = (b: Block, names: Map<string, string>): Json | null => {
  switch (b.type) {
    case "text":
      return { text: String(b.text) };
    case "image": {
      const src = b.source as { type?: string; media_type?: string; data?: string } | undefined;
      return src?.type === "base64" && src.data ? { inlineData: { mimeType: src.media_type, data: src.data } } : null;
    }
    case "tool_use": {
      const id = String(b.id);
      names.set(id, String(b.name));
      const { id: callId, sig } = decodeCallId(id);
      return { functionCall: { ...(callId ? { id: callId } : {}), name: b.name, args: b.input ?? {} }, ...(sig ? { thoughtSignature: sig } : {}) };
    }
    case "tool_result": {
      const useId = String(b.tool_use_id);
      const { id: callId } = decodeCallId(useId);
      const text = toolResultText(b);
      return { functionResponse: { ...(callId ? { id: callId } : {}), name: names.get(useId) ?? "tool", response: b.is_error ? { error: text } : { result: text } } };
    }
    default:
      return null; // thinking, documents, server tools: not portable
  }
};

/** The generateContent body for these params (the model is in the URL). */
export function toGeminiRequest(p: MessageCreateParamsNonStreaming): Json {
  const names = new Map<string, string>();
  const contents: Json[] = [];
  for (const m of p.messages) {
    const blocks = (typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content) as Block[];
    // function responses first in a user turn (they answer the model's calls), then the rest
    const ordered = [...blocks.filter((b) => b.type === "tool_result"), ...blocks.filter((b) => b.type !== "tool_result")];
    const parts = ordered.map((b) => PART_OF(b, names)).filter((x): x is Json => x !== null);
    if (parts.length) contents.push({ role: m.role === "assistant" ? "model" : "user", parts });
  }
  const decls = (p.tools ?? []).filter((t): t is typeof t & { name: string; input_schema: object } => "input_schema" in t)
    .map((t) => ({ name: t.name, ...("description" in t && t.description ? { description: t.description } : {}), parameters: toGeminiSchema(t.input_schema) }));
  const tc = p.tool_choice;
  const mode = tc?.type === "tool" ? { mode: "ANY", allowedFunctionNames: [tc.name] } : tc?.type === "any" ? { mode: "ANY" } : tc?.type === "none" ? { mode: "NONE" } : { mode: "AUTO" };
  const sys = systemText(p.system);
  return {
    contents,
    ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
    ...(decls.length ? { tools: [{ functionDeclarations: decls }], toolConfig: { functionCallingConfig: mode } } : {}),
    generationConfig: { maxOutputTokens: Math.max(p.max_tokens, MIN_OUTPUT_TOKENS) },
  };
}

/** A generateContent answer as an Anthropic Message. Thought parts are dropped (their tokens are in the usage). */
export function fromGeminiResponse(body: unknown, model: string): Message {
  const b = (body ?? {}) as {
    responseId?: string;
    candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean; thoughtSignature?: string; functionCall?: { id?: string; name?: string; args?: unknown } }[] } }[];
    promptFeedback?: { blockReason?: string };
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number; toolUsePromptTokenCount?: number };
  };
  const cand = b.candidates?.[0];
  const content: Block[] = [];
  let n = 0;
  for (const part of cand?.content?.parts ?? []) {
    if (part.functionCall?.name) {
      content.push({ type: "tool_use", id: encodeCallId(part.functionCall.id, part.thoughtSignature, n++), name: part.functionCall.name, input: part.functionCall.args ?? {} });
    } else if (typeof part.text === "string" && !part.thought && part.text.trim()) {
      content.push({ type: "text", text: part.text });
    }
  }
  const fr = cand?.finishReason;
  const hasTool = content.some((x) => x.type === "tool_use");
  const stop = fr === "MAX_TOKENS" ? "max_tokens"
    : (!cand && b.promptFeedback?.blockReason) || fr === "SAFETY" || fr === "RECITATION" || fr === "BLOCKLIST" || fr === "PROHIBITED_CONTENT" ? "refusal"
    : hasTool ? "tool_use" : "end_turn";
  const u = b.usageMetadata ?? {};
  const prompt = (u.promptTokenCount ?? 0) + (u.toolUsePromptTokenCount ?? 0);
  const cached = Math.min(u.cachedContentTokenCount ?? 0, prompt);
  return {
    id: b.responseId ?? "gemini", type: "message", role: "assistant", model, content, stop_reason: stop, stop_sequence: null,
    usage: { input_tokens: prompt - cached, output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0), cache_read_input_tokens: cached, cache_creation_input_tokens: 0 },
  } as unknown as Message;
}
