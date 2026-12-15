// Release gate (owner, 15 Dec 2026): "when users actually use it, it should show the same output as in testing".
// A release is allowed only when a live run of the full suite on the commit being released:
//   1. ran the shipped default config: same models per step, same switches and the same model env as .env.example,
//      which is the env a release ships with (app-config.ts reads it the same way for both);
//   2. ran on that exact commit;
//   3. did not drop: each prompt level's pass rate is at least the baseline's, and false-done is no higher.
// The baseline (docs/review/live/baseline.json) moves only by hand, with `--set-baseline` after a run the owner accepts.
// Usage: tsx apps/simulator/src/live/gate.ts <report.json>... --shipped <shipped-config.json> [--commit <sha>] [--set-baseline]
import fs from "node:fs";
import path from "node:path";
import type { AppConfig } from "./report.ts";

export interface LevelRow { level: number; n: number; pass: number; falseDone: number }
export interface Baseline { commit: string | null; date: string; config: Omit<AppConfig, "error">; levels: LevelRow[] }
/** `requestedTier`: the live workflow's tier input ("" = shipped default; "fast"); a release needs the shipped default. */
export interface RunSummary { commit?: string | null; date: string; appConfig?: AppConfig | null; requestedTier?: string | null; summary: { levels: LevelRow[] } }

const rate = (l: LevelRow) => (l.n ? l.pass / l.n : 0);
const pct = (x: number) => `${Math.round(100 * x)} %`;

/** The config fields that decide behaviour, in a fixed order, so two configs compare as strings. */
export function configKey(c: Omit<AppConfig, "error">): string {
  const models = Object.fromEntries(Object.entries(c.models).sort(([a], [b]) => a.localeCompare(b)));
  const env = Object.fromEntries(Object.entries(c.env ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({ models, tier: c.tier, qualityFirst: c.qualityFirst, leanShots: c.leanShots, freeDefault: c.freeDefault, ...(c.stepCalls ? { stepCalls: c.stepCalls } : {}), env });
}

/** Every reason the release is blocked; empty = allowed. Pure. */
export function gate(run: RunSummary, shipped: Omit<AppConfig, "error">, baseline: Baseline | null, commit: string | null): string[] {
  const why: string[] = [];
  const cfg = run.appConfig;
  if (!cfg || cfg.error) why.push(`The run did not record the app config${cfg?.error ? ` (${cfg.error})` : ""}.`);
  else if (configKey(cfg) !== configKey(shipped)) why.push(`The run's config differs from the shipped default. Run: ${configKey(cfg)}. Shipped: ${configKey(shipped)}.`);
  if (run.requestedTier) why.push(`The run asked for model tier "${run.requestedTier}" (the workflow's tier input); a release needs the shipped default (an empty tier).`);
  if (commit && run.commit !== commit) why.push(`The run tested commit ${run.commit ?? "unknown"}, not ${commit}.`);
  const levels = run.summary.levels;
  if (!levels.length) why.push("The run has no cases.");
  if (!baseline) why.push("No baseline yet: accept a full run with --set-baseline first.");
  else {
    for (const b of baseline.levels) {
      const r = levels.find((l) => l.level === b.level);
      if (!r || !r.n) { why.push(`Level ${b.level} was not run.`); continue; }
      if (r.n < b.n) why.push(`Level ${b.level} ran ${r.n} cases, the baseline ran ${b.n}.`);
      if (rate(r) < rate(b)) why.push(`Level ${b.level} pass rate dropped: ${pct(rate(r))} now, ${pct(rate(b))} in the baseline.`);
      if (r.falseDone > b.falseDone) why.push(`Level ${b.level} has ${r.falseDone} false done, the baseline had ${b.falseDone}.`);
    }
  }
  return why;
}

/** Several reports (one per prompt level, run side by side) as one: levels joined; config and commit must agree. */
export function joinRuns(runs: RunSummary[]): RunSummary {
  const first = runs[0]!;
  const keys = new Set(runs.map((r) => (r.appConfig && !r.appConfig.error ? configKey(r.appConfig) : "none")));
  const commits = new Set(runs.map((r) => r.commit ?? "unknown"));
  const tiers = [...new Set(runs.map((r) => r.requestedTier ?? "").filter(Boolean))];
  const levels = new Map<number, LevelRow>();
  for (const r of runs) for (const l of r.summary.levels) {
    const a = levels.get(l.level) ?? { level: l.level, n: 0, pass: 0, falseDone: 0 };
    levels.set(l.level, { level: l.level, n: a.n + l.n, pass: a.pass + l.pass, falseDone: a.falseDone + l.falseDone });
  }
  return {
    date: first.date,
    commit: commits.size === 1 ? first.commit : `mixed (${[...commits].join(", ")})`,
    ...(tiers.length ? { requestedTier: tiers.join(", ") } : {}),
    appConfig: keys.size === 1 ? first.appConfig : { ...(first.appConfig ?? { models: {}, tier: "?", qualityFirst: false, leanShots: false, freeDefault: false, env: {} }), error: "the reports ran with different configs" },
    summary: { levels: [...levels.values()].sort((a, b) => a.level - b.level) },
  };
}

const main = () => {
  const args = process.argv.slice(2);
  const opt = (k: string) => (args.includes(k) ? args[args.indexOf(k) + 1] ?? null : null);
  const shippedFile = opt("--shipped");
  const commit = opt("--commit");
  const reports = args.filter((a, i) => !a.startsWith("--") && !["--shipped", "--commit"].includes(args[i - 1] ?? ""));
  if (!shippedFile || !reports.length) { console.error("usage: gate.ts <report.json>... --shipped <shipped-config.json> [--commit <sha>] [--set-baseline]"); process.exit(2); }
  const run = joinRuns(reports.map((f) => JSON.parse(fs.readFileSync(f, "utf8")) as RunSummary));
  const shipped = JSON.parse(fs.readFileSync(shippedFile, "utf8")) as AppConfig;
  const baseFile = path.resolve(import.meta.dirname, "../../../../docs/review/live/baseline.json");
  if (args.includes("--set-baseline")) {
    const { error: _e, ...config } = run.appConfig ?? shipped;
    const b: Baseline = { commit: run.commit ?? null, date: run.date, config, levels: run.summary.levels };
    fs.writeFileSync(baseFile, `${JSON.stringify(b, null, 1)}\n`);
    console.log(`Baseline set from ${reports.join(", ")}.`);
    return;
  }
  const baseline = fs.existsSync(baseFile) ? (JSON.parse(fs.readFileSync(baseFile, "utf8")) as Baseline) : null;
  const why = gate(run, shipped, baseline, commit);
  for (const l of run.summary.levels) console.log(`Level ${l.level}: ${l.pass}/${l.n} passed, ${l.falseDone} false done`);
  if (why.length) { console.log("RELEASE BLOCKED:"); for (const w of why) console.log(`- ${w}`); process.exit(1); }
  console.log("Release gate passed.");
};

if (import.meta.url === `file://${process.argv[1]}`) main();
