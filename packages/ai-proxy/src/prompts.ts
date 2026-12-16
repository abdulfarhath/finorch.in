/**
 * Runtime prompt loader (docs/07). Reads prompts/system/*.md and the tool schema named in its
 * front matter from disk; never rewrites them. Splits each prompt for caching (docs/06 §5):
 * stable text (system, cached) first, then the variable sections, cut at `<!-- cache breakpoint -->`.
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import type { TextBlockParam, Tool } from "@anthropic-ai/sdk/resources/messages";
import { z } from "zod";
import { readLive } from "./live-file.ts";

// orchestrator-v21.md (v2.1, was orchestrator.md) + card.schema.json stay only for the evals runner (apps/simulator evals/route.ts);
// the app uses orchestrator.md (was commander.md, FX4.4 / loop 10.3).
export type PromptName =
  | "resolver" | "recipe-writer" | "legality" | "orchestrator" | "change-summary"
  | "explorer" | "recipe-tidy" | "orchestrator-v21" | "order-values" | "order-propose" | "order-site" | "brain" | "chat-summary"
  | "route-skill" | "skill-describe" | "plan" | "check" | "confirm" | "list-map" | "extraction-map" | "pick-control" | "research";

export interface Prompt {
  id: PromptName;
  version: string;
  modelClass: "small" | "large";
  /** Front matter `extended_thinking: true`. call() uses tool_choice auto for these and for every large-model prompt (A-87). */
  thinking: boolean;
  /** Text before the first section that holds a variable. No variables. */
  stable: string;
  /** Variable part, split at cache breakpoints. All but the last get a cache breakpoint. */
  dynamic: string[];
  tool: Tool;
}

const zMeta = z.object({
  id: z.string(),
  version: z.string(),
  model_class: z.enum(["small", "large"]),
  schema: z.string(),
  extended_thinking: z.enum(["true", "false"]).optional(),
});

interface JsonSchema {
  [k: string]: unknown;
  title?: string;
  description?: string;
  properties?: Record<string, Record<string, unknown>>;
  required?: string[];
  oneOf?: JsonSchema[];
}

const BREAKPOINT = "<!-- cache breakpoint -->";
const EPHEMERAL = { type: "ephemeral" } as const;

let root: string | undefined;
/** Repo root = first folder above the working directory that has prompts/system. */
const repoRoot = (): string => {
  if (root) return root;
  for (let d = process.cwd(); ; ) {
    if (existsSync(join(d, "prompts", "system"))) return (root = d);
    const up = dirname(d);
    if (up === d) throw new Error(`prompts/system not found above ${process.cwd()}`);
    d = up;
  }
};

/**
 * Tool definition from a prompts/schemas file. The API needs a plain object at the top, so a top-level
 * `allOf` is dropped and a top-level `oneOf` is merged into one object (shared `const` keys become an enum).
 * The zod mirror in @orchesh/shared still checks the exact shape (R13).
 */
// shortcut: tool input_schema is a flattened copy of the JSON schema (top-level allOf/oneOf removed) — upgrade: send the exact schema once the API accepts top-level combinators
const toTool = (s: JsonSchema): Tool => {
  const { $schema: _s, title = "output", description, allOf: _a, oneOf, ...rest } = s;
  const name = title.replace(/[^a-zA-Z0-9_-]+/g, "_");
  const desc = description ?? `Return the ${title} as the input of this tool.`;
  if (!oneOf) return { name, description: desc, input_schema: { ...rest, type: "object" } };
  const props: Record<string, Record<string, unknown>[]> = {};
  for (const v of oneOf) for (const [k, p] of Object.entries(v.properties ?? {})) (props[k] ??= []).push(p);
  const properties = Object.fromEntries(Object.entries(props).map(([k, ps]) =>
    [k, ps.every((p) => "const" in p) ? { enum: ps.map((p) => p.const) } : ps[0]]));
  const required = oneOf.map((v) => v.required ?? []).reduce((a, b) => a.filter((k) => b.includes(k)));
  return { name, description: desc, input_schema: { type: "object", additionalProperties: false, properties, required } };
};

/**
 * A tool schema built by code (FX4.2 `show_card`): for prompts whose front matter `schema:` is not a file
 * (orchestrator.md: "union of the 17 template schemas", AUDIT X6). The prompt text is never edited.
 */
export interface CodeTool {
  name: string;
  description: string;
  input_schema: Tool["input_schema"];
}

/** Front matter `schema:` names a file in the repo (else code must supply the tool). */
const isSchemaFile = (s: string) => /^[\w./-]+\.json$/.test(s);

/**
 * D-rev15: the absolute path of a front matter schema file, only inside `<root>/prompts/schemas/`. A `..` segment,
 * an absolute path or anything that resolves outside that folder throws (a prompt file cannot read other files).
 */
export const schemaPath = (root: string, schema: string): string => {
  if (schema.split(/[\\/]/).includes("..")) throw new Error(`schema path ${schema}: ".." is not allowed`);
  const base = resolve(root, "prompts", "schemas") + sep;
  const full = resolve(root, schema);
  if (!full.startsWith(base)) throw new Error(`schema path ${schema}: must be under prompts/schemas/`);
  return full;
};

type PromptText = Omit<Prompt, "tool" | "id"> & { fileId: string; schema: string };

/** One prompt file: front matter + text split for caching. The name checks are in loadPrompt. */
const parsePromptFile = (text: string): PromptText => {
  const raw = text.replace(/\r\n/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  if (!m) throw new Error("no front matter");
  const meta = zMeta.parse(Object.fromEntries(m[1]!.split("\n").map((l) => {
    const i = l.indexOf(":");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  })));
  const sections = m[2]!.split(/^(?=# )/m);
  const first = sections.findIndex((s) => s.includes("{{"));
  if (first < 1) throw new Error("needs stable text before its variables");
  return {
    fileId: meta.id,
    schema: meta.schema,
    version: meta.version,
    modelClass: meta.model_class,
    thinking: meta.extended_thinking === "true",
    stable: sections.slice(0, first).join("").trim(),
    dynamic: sections.slice(first).join("").split(BREAKPOINT).map((s) => s.trim()),
  };
};
const parseToolFile = (text: string): Tool => toTool(JSON.parse(text) as JsonSchema);

/**
 * Loads a prompt. `codeTool` is required when the front matter names no schema file (orchestrator) and replaces
 * the file tool otherwise. The prompt file and its schema file are read through readLive (D-154, D-live1): in dev an
 * edit of either is used on the next call (no server restart); production reads each once.
 */
export const loadPrompt = (name: PromptName, codeTool?: CodeTool): Prompt => loadPromptFrom(repoRoot(), name, codeTool);

/** loadPrompt with the repo root given (tests use a temp folder with prompts/system and prompts/schemas). */
export const loadPromptFrom = (dir: string, name: PromptName, codeTool?: CodeTool): Prompt => {
  let p: PromptText;
  try {
    p = readLive(join(dir, "prompts", "system", `${name}.md`), "prompt", parsePromptFile);
  } catch (e) {
    throw new Error(`prompt ${name}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  if (p.fileId !== name) throw new Error(`prompt ${name}: front matter id is ${p.fileId}`);
  const { fileId: _f, schema, ...text } = p;
  const base = { id: name, ...text };
  if (codeTool) return { ...base, tool: { ...codeTool, input_schema: { ...codeTool.input_schema, type: "object" } } };
  if (isSchemaFile(schema)) return { ...base, tool: readLive(schemaPath(dir, schema), "tool", parseToolFile) };
  throw new Error(`prompt ${name}: front matter names no schema file; the caller must pass the tool schema`);
};

/** Fills `{{name}}` slots. Every slot needs a variable and every variable needs a slot. */
export const render = (p: Prompt, vars: Record<string, string>) => {
  const used = new Set<string>();
  const fill = (t: string) => t.replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    const v = vars[k];
    if (v === undefined) throw new Error(`prompt ${p.id}: missing variable ${k}`);
    used.add(k);
    return v;
  });
  const system: TextBlockParam[] = [{ type: "text", text: p.stable, cache_control: EPHEMERAL }];
  const user: TextBlockParam[] = p.dynamic.map((t, i) => (i < p.dynamic.length - 1
    ? { type: "text", text: fill(t), cache_control: EPHEMERAL }
    : { type: "text", text: fill(t) }));
  const extra = Object.keys(vars).filter((k) => !used.has(k));
  if (extra.length) throw new Error(`prompt ${p.id}: unknown variable(s) ${extra.join(", ")}`);
  return { system, user };
};
