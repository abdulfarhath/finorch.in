// Prints the app config FINORCH runs with, as JSON, read from the app's own code (apps/web/src/lib/ai/models.ts and
// lib/policy.ts), so the live report shows what was really used. Run by run.ts with the web tsconfig and the app's env:
//   TSX_TSCONFIG_PATH=apps/web/tsconfig.json tsx --env-file=.env apps/simulator/src/live/app-config.ts <repo>
// The imports are dynamic on purpose: the simulator's typecheck must not compile the web app. Prints no secret: model
// names and switches only.
import path from "node:path";
import { pathToFileURL } from "node:url";

const repo = process.argv[2] ?? path.resolve(import.meta.dirname, "../../../..");
const web = (f: string) => pathToFileURL(path.join(repo, "apps/web/src/lib", f)).href;
const models = (await import(web("ai/models.ts"))) as { modelMap(): Record<string, string>; modelTier(): string };
const policy = (await import(web("policy.ts"))) as { qualityFirst(): boolean; leanShots(): boolean; freeDefault(): boolean; stepCalls?(): string; researchOn?(): boolean };
const env = Object.fromEntries(
  ["MODEL_SMALL", "MODEL_LARGE", "FINORCH_MODEL_TIER", "QUALITY_FIRST", "QUALITY_PAGE_MODEL", "QUALITY_SHOTS", "FINORCH_FREE_DEFAULT", "FINORCH_STEP_CALLS", "FINORCH_RESEARCH"]
    .filter((k) => (process.env[k] ?? "").trim())
    .map((k) => [k, process.env[k]!.trim().slice(0, 80)]),
);
console.log(JSON.stringify({ models: models.modelMap(), tier: models.modelTier(), qualityFirst: policy.qualityFirst(), leanShots: policy.leanShots(), freeDefault: policy.freeDefault(), ...(policy.stepCalls ? { stepCalls: policy.stepCalls() } : {}), ...(policy.researchOn ? { research: policy.researchOn() } : {}), env }));
process.exit(0);
