import { z } from "zod";

/** Where a taught skill goes: `sub:<id>` new version, `agent:<id>` new sub-agent, `new` new agent. */
export const zTarget = z.string().regex(
  /^(new|(sub|agent):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/,
  "Choose where the skill goes.",
);

export type Target = { kind: "sub" | "agent"; id: string } | { kind: "new" };

/** Call only on a value that passed zTarget. */
export function parseTarget(v: string): Target {
  if (v === "new") return { kind: "new" };
  const [kind, id] = v.split(":") as ["sub" | "agent", string];
  return { kind, id };
}
