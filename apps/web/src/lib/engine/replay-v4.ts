/**
 * CORE2-3 (SPEC-5 §5.2): the replay side of recipe v2 = file format 4. The replay loop (loop.ts) keeps its order
 * (R6: cache, rules, AI, you); for a format 4 recipe these parts change:
 *
 * | rule | here |
 * | RC-2 | `{param}` targets are matched by the hashes of the run's values (run value, recipe default, profile value): |
 * |      | the filled text is never built, so it can reach no model and no log. |
 * | RC-5 | `v4Pages`: the page is a recipe page by URL pattern + half of its landmarks, not by its label hash. |
 * | RC-6 | `strict`: role + name, two matches are a miss; `selectors` as ordered fallbacks. |
 * | RC-7 | the cache key is (intent template, page id, param names); a param target is never cached (its fingerprint |
 * |      | would hold the value). |
 * | RC-8 | a miss: ONE explorer look at the step (self-heal: the intent template, the masked page table, the value |
 * |      | names), then the step's check. `healNote`: the healed label (as a template) for the next version. |
 */
import { AiError } from "@orchesh/ai-proxy";
import { bindHash, runValueTags, withUser, type RepairNote, type Tx } from "@orchesh/db";
import {
  asPost, checkExpect, checkPost, foldForms, listTargetOf, nameMatches, pageMatches, pagesOf, stepCacheKey, strictMatch, targetHasParam, urlMatches,
  type Check, type ParamHashes, type Post, type ResolveDeps,
} from "@orchesh/resolver";
import { zActOp, type Act, type Recipe, type RecipePage, type RecipeParam, type RecipeStart, type RecipeStep } from "@orchesh/shared";
import { textHash, type Snapshot } from "@orchesh/snapshot";
import { actionableCount, loadDecision, LOAD_BACKOFF_MS, LOAD_MIN_CONTROLS, showsGate } from "./guard";
import { explore } from "./explorer";
import { qualityFirst } from "../policy";
import { listPlaceAllowed, savedLabel, tagsOfRun } from "./learn-v4";
import { appDb } from "../db";
import { fileArrived } from "./step-file";

export interface V4 {
  pages: Readonly<Record<string, RecipePage>>;
  start: RecipeStart;
  params: readonly RecipeParam[];
  /** True when the tab's URL fits the URL pattern of recipe page `id` (landmarks aside). */
  urlFits(id: string, host: string | undefined, snap: Snapshot): boolean;
}

/** The format 4 parts of a verified recipe, or undefined for a format 3 recipe (replayed as before). */
export function v4Of(recipe: Recipe): V4 | undefined {
  if (recipe.format !== 4 || !recipe.start || !recipe.pages) return undefined;
  const pages = recipe.pages;
  return {
    pages, start: recipe.start, params: recipe.params ?? [],
    urlFits: (id, host, snap) => !!pages[id] && host !== undefined && urlMatches(pages[id]!.url_pattern, host, snap.url_path),
  };
}

/** The recipe pages the snapshot is (RC-5). */
export const v4Pages = (v4: V4, host: string | undefined, snap: Snapshot) => pagesOf(v4.pages, host, snap);

/**
 * The text hashes each param can have for this run (V-3 order: the run's value, the profile value of the same name,
 * the recipe default). Hashes only, read per step (a value saved on a missing_data card counts at once).
 */
export async function paramHashes(tx: Tx, runId: string, params: readonly RecipeParam[]): Promise<ParamHashes> {
  const { exact, prefix } = await runValueTags(tx, runId);
  const by = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, p: string, h: string) => (m.get(p) ?? m.set(p, new Set()).get(p)!).add(h);
  for (const [h, tag] of exact) {
    const m = /^session\.([a-z0-9_]+)$/.exec(tag);
    if (m) add(by, m[1]!, h);
  }
  for (const p of params) if (p.default !== undefined) add(by, p.name, textHash(p.default));
  // Replay-lists A1: the case-free hashes (bind_hash, the user's salt) of the same values: "HUSNA" is the value "husna".
  const folded = new Map<string, Set<string>>();
  for (const [b, tag] of prefix.hashes) {
    const m = /^session\.([a-z0-9_]+)$/.exec(tag);
    if (m) add(folded, m[1]!, b);
  }
  for (const p of params) if (p.default !== undefined) add(folded, p.name, bindHash(prefix.salt, p.default));
  const hashes: ParamHashes = (p) => by.get(p);
  hashes.fold = (p, text) => {
    const set = folded.get(p);
    return !!set?.size && foldForms(text).some((f) => set.has(bindHash(prefix.salt, f)));
  };
  return hashes;
}

export interface HealContext {
  runId: string;
  userId: string;
  sessionId: string | null;
  /** The skill's name and the step's place (1-based), for the explorer's goal. */
  name: string;
  stepNo: number;
  /** Intent templates of the steps before this one. */
  done: string[];
  /** Adds the model turns a self-heal used to the step's count (R7). */
  turns(n: number): void;
  site?: string;
  /** The tab's host now (page identity of the check). */
  host(): string | undefined;
  /** An AiError of the self-heal (caps: the loop pauses instead of handing over). */
  aiError(e: AiError): void;
  /** CORE2-4: a fresh look at the page after `waitMs` (the postcondition poll). */
  look?(waitMs: number): Promise<Snapshot | undefined>;
  /** Q5/Q6: a fresh look that carries the extension's masked screenshot frame (unchecked: explore() verifies it). */
  lookShot?(snap: Snapshot): Promise<{ snap: Snapshot; shot?: unknown; epoch?: number } | undefined>;
  /**
   * Replay-lists B2: "heal" (default) = the self-heal look; "explore" = the fallback after the self-heal ran out: the
   * explorer works this one step as in a learning run (its own page role, the full table, FALLBACK_TURNS turns), under
   * the same guards (the resolver's gate and bind checks, the extension's act guard, the step's check).
   */
  mode?: "heal" | "explore";
  /** Replay-lists A3: the page the heal's act was chosen on (ids of its answer refer to it). */
  acted?(snap: Snapshot): void;
}

/** RC-8: AI re-inferences per step miss in a format 4 replay: one look, then the user. */
export const HEAL_TURNS = 1;
/** Q5: in quality mode a step miss gets up to 3 Opus looks (full table, screenshot, the saved steps so far), then the user. */
export const QUALITY_HEAL_TURNS = 3;
/** Replay-lists B2: the explorer's turns on one step after the self-heal ran out (the retry ladder's "other way" rung), then the user. */
export const FALLBACK_TURNS = 2;

const FIELD_OPS: readonly string[] = [zActOp.enum.TYPE, zActOp.enum.SELECT, zActOp.enum.UPLOAD];

/**
 * fix7 (LOW-2): the check of a step with `saves_file`: the file arriving replaces only the PAGE-CHANGE part of the step's
 * check. A field error on the page after the click still stops (failure `field_error` goes to the human, not the ladder's re-click).
 */
export function fileStepCheck(pageCheck: ReturnType<typeof v4Check>, file: { arrived: boolean }) {
  return (st: RecipeStep, after: Snapshot, fp: Parameters<typeof checkExpect>[2]): Check => {
    const c = pageCheck(st, after, fp);
    if (!c.ok && c.failure === "field_error") return c;
    return file.arrived ? { ok: true } : { ok: false, failure: "expect_failed", detail: "the file did not arrive" };
  };
}

/**
 * The step's check after an act (format 4): a field as before (filled, no field error); a click whose step names the
 * page after it (`post.page`) passes when the page is that recipe page; any other click as before minus the exact
 * signature (RC-5: `next_page` is not used). CORE2-4 (SPEC-5 §5.3): then the step's postcondition (`post`, the
 * registry in @orchesh/resolver, `{param}` by the run's value hashes): a failure is `expect_failed`, so the resolver
 * looks again (~5 s), then self-heals (RC-8), then the step needs repair (PC-3).
 */
export function v4Check(v4: V4, host: () => string | undefined, hashes?: ParamHashes) {
  const base = (step: RecipeStep, after: Snapshot, fp: Parameters<typeof checkExpect>[2]): Check => {
    if (step.op && FIELD_OPS.includes(step.op)) return checkExpect(step, after, fp);
    const next = step.post?.page;
    if (typeof next === "string" && v4.pages[next]) {
      return pageMatches(v4.pages[next]!, host(), after) ? { ok: true } : { ok: false, failure: "expect_failed", detail: `the page after it is not page ${next}` };
    }
    const { next_page: _sig, ...expect } = step.expect ?? {};
    return checkExpect({ ...step, expect }, after, fp);
  };
  return (step: RecipeStep, after: Snapshot, fp: Parameters<typeof checkExpect>[2]): Check => {
    const c = base(step, after, fp);
    if (!c.ok || !hashes) return c; // no value hashes given: the page check only (CORE2-3)
    const h = host();
    const v = checkPost(asPost(step.post), { snap: after, ...(h ? { host: h } : {}), hashes, pages: v4.pages });
    return v.pass ? c : { ok: false, failure: "expect_failed", detail: `postcondition: ${v.reason}`.slice(0, 200) };
  };
}

/**
 * CORE2-4 (SPEC-5 §5.3): the postcondition of a gate step the user did (a closed gate is not the proof): send /
 * submit as stored; any other gate (login, OTP, captcha, payment …) = that gate is gone from the page. Undefined =
 * no postcondition (a format 3 step, or not a gate step).
 */
export function gateStepPost(step: RecipeStep): Post | undefined {
  const post = asPost(step.post);
  if (!post || !step.gate) return undefined;
  if (post.kind === "send" || post.kind === "submit") return post;
  if (post.kind === "gate") return { ...post, gate: post.gate ?? step.gate };
  return undefined;
}

/** The self-heal goal (RC-8): the skill and the step's intent template; never a value. */
export const healGoal = (c: Pick<HealContext, "name" | "stepNo">, step: RecipeStep) =>
  `Saved skill "${c.name}", step ${c.stepNo}: ${step.intent}. Do only this step, on the page as it is now.`;

/** Replay-lists B2: the fallback explorer's goal: the same step, any working way (intent template only, never a value). */
export const fallbackGoal = (c: Pick<HealContext, "name" | "stepNo">, step: RecipeStep) =>
  `Task "${c.name}", step ${c.stepNo}: ${step.intent}. The saved way of doing this step did not work on this page: find another way to do only this step now (wait for the page if it is still loading).`;

/**
 * An explorer answer as a resolver act (a step act only; anything else is BLOCKED: the step goes to repair).
 * Replay-lists B1: WAIT stays WAIT ("the results are still loading"): the resolver waits for the page to settle and
 * looks again (resolve(): T3), it never ends the step.
 */
export function healAct(a: { op: string; target_id?: number; value?: string; file?: string; reason: string }): Act {
  const reason = a.reason.slice(0, 120) || "self-heal";
  if (a.op === zActOp.enum.WAIT) return { op: zActOp.enum.WAIT, reason };
  // Replay-lists B2: the fallback explorer may say the step is already done: code checks it (resolver DONE).
  if (a.op === zActOp.enum.DONE) return { op: zActOp.enum.DONE, reason };
  if (a.op === zActOp.enum.CLICK && a.target_id !== undefined) return { op: zActOp.enum.CLICK, target_id: a.target_id, reason };
  if ((a.op === zActOp.enum.TYPE || a.op === zActOp.enum.SELECT) && a.target_id !== undefined && a.value && /^session\.[a-z0-9_]+$/.test(a.value)) {
    return { op: a.op, target_id: a.target_id, bind: a.value, reason };
  }
  if (a.op === zActOp.enum.UPLOAD && a.target_id !== undefined && a.file) return { op: zActOp.enum.UPLOAD, target_id: a.target_id, file: a.file, reason };
  // Live run 4: the self-heal names the item to drag; code adds the drop place from the saved step (resolver `withDrop`).
  if (a.op === zActOp.enum.DRAG && a.target_id !== undefined) return { op: zActOp.enum.DRAG, target_id: a.target_id, reason };
  return { op: zActOp.enum.BLOCKED, reason: `${a.op}: ${reason}`.slice(0, 120) };
}

/**
 * The resolver deps of a format 4 step: strict match, the RC-7 cache key (none for a target that names a param: its
 * fingerprint would hold the value), the page check, the explorer self-heal.
 */
export async function v4Deps(v4: V4, base: ResolveDeps, c: HealContext, step: RecipeStep): Promise<ResolveDeps> {
  const hashes = await withUser(appDb(), c.userId, (t) => paramHashes(t, c.runId, v4.params));
  // fix6 (M-2): a step with `saves_file` is done when its file arrived for this step in this run (a download usually changes
  // no page). The check is sync, so the file is looked for right after the act and after each postcondition look (~5 s in all);
  // a file that never arrives is `expect_failed`, which goes down the normal ladder (never a silent pass).
  const file = step.saves_file ? { arrived: false } : undefined;
  const probe = async () => { if (file && !file.arrived) file.arrived = await fileArrived(c.userId, c.runId, step.id, 0); };
  const pageCheck = v4Check(v4, c.host, hashes);
  return {
    ...base,
    strict: (st, s) => strictMatch(st, s, hashes),
    cacheKey: targetHasParam(step) ? undefined : { page: step.page, key: stepCacheKey(step) },
    // C1: a param step leaves role + page only (no label: it would be the value), so the next replay can skip its confirm.
    ...(targetHasParam(step) ? { sigOnly: { page: step.page, key: stepCacheKey(step) } } : {}),
    check: file ? fileStepCheck(pageCheck, file) : pageCheck,
    aiTurnsMax: c.mode === "explore" ? FALLBACK_TURNS : qualityFirst() ? QUALITY_HEAL_TURNS : HEAL_TURNS, // Q5: up to 3 Opus looks, then the user
    ...(file ? { execute: async (act: Act) => { file.arrived = false; const snap = await base.execute(act); await probe(); return snap; } } : {}),
    ...(c.look ? { look: file ? async (ms: number) => { const snap = await c.look!(ms); await probe(); return snap; } : c.look } : {}),
    aiResolve: async (input) => {
      if (!c.sessionId || !input.snapshot) return { op: zActOp.enum.BLOCKED, reason: "no page to look at" };
      const sessionId = c.sessionId;
      // D-fixg: the self-heal never looks at a page that is still loading (0 controls: a chat app's splash). It looks again with
      // training's back-off (guard.ts), then hands the step to the user. No model call on an empty page.
      // A page that shows a gate has loaded (a Submit page with one button): no wait, the gate decides (as in training).
      let snap = input.snapshot;
      for (let n = 0; ; n++) {
        const d = loadDecision({ waits: n, controls: actionableCount(snap), sig: snap.page_sig, max: LOAD_BACKOFF_MS.length, min: LOAD_MIN_CONTROLS, gate: showsGate(snap) });
        if (d === "go" || d === "few_ok") break;
        const next = d === "wait" && c.look ? await c.look(LOAD_BACKOFF_MS[n]!) : undefined;
        if (!next) return { op: zActOp.enum.BLOCKED, reason: "the page did not load" };
        snap = next;
      }
      // Q5/Q6 (quality mode): one more look that brings the masked screenshot of this page (every input and echoed value covered).
      let shot: unknown;
      let shotEpoch: number | undefined;
      if (qualityFirst() && c.lookShot) {
        const seen = await c.lookShot(snap);
        if (seen) { snap = seen.snap; shot = seen.shot; shotEpoch = seen.epoch; }
      }
      const out = await withUser(appDb(), c.userId, async (t) => {
        try {
          const fallback = c.mode === "explore";
          return await explore(t, {
            runId: c.runId, userId: c.userId, sessionId, goal: fallback ? fallbackGoal(c, input.step) : healGoal(c, input.step), done: c.done,
            lastError: input.last_failure, snap, site: c.site, role: fallback ? "page" : "heal", ...(fallback ? { full: true } : {}),
            ...(c.host() ? { tabHost: c.host() } : {}), // D-sites: the notes of the site the tab is on
            ...(shot ? { shot, ...(shotEpoch !== undefined ? { shotEpoch } : {}) } : {}),
          });
        } catch (e) {
          if (e instanceof AiError) return e;
          throw e;
        }
      });
      if (out instanceof AiError) { c.aiError(out); throw out; }
      c.turns(out.turns);
      const act = healAct(out.acts[0]!); // CORE3-A2: a self-heal takes the first act of the list only
      c.acted?.(snap);
      // RC-6: the explorer's table cuts repeated rows, so it may see one of two equal rows: a self-heal never picks
      // one of the elements the strict match found ambiguous (the user picks).
      const el = act.target_id === undefined ? undefined : snap.els.find((e) => e.id === act.target_id);
      const m = strictMatch(input.step, snap, hashes);
      if (el && !m.el && m.failure === "ambiguous" && el.role === input.step.target?.role
        && nameMatches(input.step.target.name ?? input.step.target.label[0]!, el.label, hashes)) {
        return { op: zActOp.enum.BLOCKED, reason: `two or more elements match "${input.step.target.name ?? input.step.target.label[0]}"`.slice(0, 120) };
      }
      return act;
    },
  };
}

/**
 * RC-8: the self-heal acted on `targetId`: when that control's label (as a template: a value becomes `{param}`) is
 * not the step's name, a `target` note puts it in the next version. None for a secret field, a list row, an empty
 * label or a label that holds another value (R2).
 */
export async function healNote(t: Tx, runId: string, step: RecipeStep, snap: Snapshot, targetId: number | undefined, recipe?: Pick<Recipe, "steps">): Promise<RepairNote | undefined> {
  if (targetId === undefined || !step.target) return undefined;
  const el = snap.els.find((e) => e.id === targetId);
  // Replay-lists A3: a healed click on an item of a VALUE-DEPENDENT result list (an earlier step types the order's
  // value) is saved as its list place, so the next replay takes the same place with no model call. Never for an item
  // whose whole name is the value (a chat row), never for a secret field.
  const list = step.op === "CLICK" && el && !el.secret && el.role === step.target.role ? listTargetOf(snap, el) : undefined;
  const at = recipe ? recipe.steps.findIndex((s) => s.id === step.id) : -1;
  if (list && recipe && at >= 0) {
    const tags = await tagsOfRun(t, runId);
    const label = el?.label ? savedLabel(el.label.trim(), tags) : undefined;
    if (listPlaceAllowed(step, label ?? "", list.key, recipe.steps.slice(0, at), recipe.steps.slice(at + 1), tags)) return { kind: "target", before: step.id, role: el!.role, label: label && /\{[a-z]/.test(label) ? label.slice(0, 120) : `${el!.role} ${list.n + 1}`, list };
  }
  if (!el?.label || el.secret || el.row) return undefined;
  const label = savedLabel(el.label.trim(), await tagsOfRun(t, runId));
  if (!label) return undefined;
  const now = (step.target.name ?? step.target.label[0] ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (label.toLowerCase().replace(/\s+/g, " ").trim() === now) return undefined;
  return { kind: "target", before: step.id, role: el.role, label: label.slice(0, 120) };
}
