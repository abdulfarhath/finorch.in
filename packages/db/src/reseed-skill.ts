/**
 * pnpm --filter @orchesh/db run reseed-skill -- <user email> [--sign-dev]
 *
 * Dev tool: writes the current REG-01 seed files (packages/db/seed/reg01) as a NEW version of the user's
 * GST › Registration skill, through the normal path (writeSkillVersion: zod + cross-file checks, content hash,
 * canonical bytes in the BlobStore). The version is left as a draft for the user to approve (R8). Running it
 * again with the same files writes nothing.
 *
 * It also adds the synthetic profile fields the new recipe binds (registration details, promoters, signatory) to the
 * user's clients named "... canary client <n>" (n = 1..20, packages/shared canary.ts), only where a field is missing.
 * Canary values only (B7); values are never printed.
 *
 * --sign-dev: also approves and signs the draft ON THE USER'S BEHALF, as the dev seed does for the demo user (A-52).
 * Dev only: refused unless KEY_PROVIDER=local. Logged here and in the audit log. A real user approves in the UI.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { CANARY_CLIENTS, CANARY_SIM_CLIENTS, type CanaryClient, isPlainField, zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { audit } from "./audit.ts";
import { createDb, withUser } from "./client.ts";
import { agents, clientFields, clients, piiVault, skills, subagents, users } from "./schema.ts";
import { approveAndSign, canonicalJson, contentHash, writeSkillVersion } from "./skills.ts";
import { uuidv7 } from "./uuidv7.ts";

const [email, ...flags] = process.argv.slice(2).filter((a) => a !== "--");
if (!email) throw new Error("usage: reseed-skill <user email> [--sign-dev]");
const signDev = flags.includes("--sign-dev");
if (signDev && (process.env.KEY_PROVIDER ?? "local") !== "local") throw new Error("--sign-dev is for local dev only (KEY_PROVIDER=local)");
// Approval is the user's (R8): signing on their behalf is for throwaway e2e test users only, never the demo user or a real one.
if (signDev && !/^e2e-[^@]+@example\.invalid$/.test(email)) throw new Error("--sign-dev is for e2e test users only (e2e-…@example.invalid); other users approve the draft in the UI (R8)");
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
const db = createDb(url);

const FILES = ["fieldmap.json", "gates.json", "recipe.json"] as const;
const raw = Object.fromEntries(FILES.map((f) =>
  [f, JSON.parse(readFileSync(new URL(`../seed/reg01/${f}`, import.meta.url), "utf8")) as unknown]));
// Same bytes writeSkillVersion stores (parsed, canonical JSON), so the hash tells whether this version exists already.
const parsed = { "fieldmap.json": zFieldmap.parse(raw["fieldmap.json"]), "gates.json": zGates.parse(raw["gates.json"]), "recipe.json": zRecipe.parse(raw["recipe.json"]) };
const hash = contentHash(FILES.map((path) => ({ path, sha256: createHash("sha256").update(canonicalJson(parsed[path])).digest("hex") })));

const PEOPLE: readonly CanaryClient[] = [...CANARY_CLIENTS, ...CANARY_SIM_CLIENTS];
const kp = keyProviderFromEnv();

const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
if (!user) throw new Error("user not found");
const userId = user.id;

// DATABASE_URL is the owner role, which RLS does not filter: every read below names the user explicitly.
await withUser(db, userId, async (tx) => {
  const [sub] = await tx.select({ id: subagents.id }).from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId))
    .where(and(eq(subagents.userId, userId), eq(agents.slug, "gst"), eq(subagents.slug, "registration")));
  if (!sub) throw new Error("the user has no GST › Registration sub-agent");

  // ── profile fields of the canary clients ──
  const list = await tx.select({ id: clients.id, name: clients.displayName }).from(clients).where(eq(clients.userId, userId));
  for (const c of list) {
    const n = Number(/canary client (\d+)$/i.exec(c.name)?.[1]);
    const canary = PEOPLE[n - 1];
    if (!canary) continue;
    const have = await tx.select({ field: clientFields.field, plain: clientFields.plainValue }).from(clientFields)
      .where(and(eq(clientFields.userId, userId), eq(clientFields.clientId, c.id)));
    const constitution = have.find((f) => f.field === "client.constitution")?.plain;
    if (constitution && constitution !== canary.constitution) {
      console.log(`reseed: "${c.name}": constitution differs from canary${n}, profile left as it is`);
      continue;
    }
    const known = new Set(have.map((f) => f.field));
    let added = 0;
    for (const key of Object.keys(canary) as (keyof CanaryClient)[]) {
      const value = canary[key];
      const field = `client.${key}`;
      if (key === "ref" || value === undefined || known.has(field)) continue;
      if (isPlainField(key)) {
        await tx.insert(clientFields).values({ userId, clientId: c.id, field, plainValue: value, valid: true });
      } else {
        const token = uuidv7();
        await tx.insert(piiVault).values({ userId, token, clientId: c.id, piiType: key, ...(await encrypt(kp, value, token)) });
        await tx.insert(clientFields).values({ userId, clientId: c.id, field, vaultToken: token, valid: true });
      }
      added++;
    }
    if (added) await audit(tx, { userId, actor: "system", action: "client.field.update", target: c.id, detail: `dev reseed: ${added} synthetic profile fields added` });
    console.log(`reseed: "${c.name}": ${added} synthetic profile fields added (canary${n})`);
  }

  // ── the skill version ──
  const [same] = await tx.select().from(skills).where(and(eq(skills.userId, userId), eq(skills.subagentId, sub.id), eq(skills.contentHash, hash)));
  let draft = same;
  if (same) console.log(`reseed: v${same.version} (${hash.slice(0, 12)}) exists already, status ${same.status}; nothing written`);
  else {
    draft = await writeSkillVersion(tx, { userId, subagentId: sub.id, files: raw });
    await audit(tx, { userId, actor: "system", action: "skill.draft", target: draft.id, detail: `v${draft.version} · ${hash.slice(0, 12)} · dev reseed of the REG-01 seed files` });
    console.log(`reseed: wrote v${draft.version} (${hash.slice(0, 12)}) as a draft for the user to approve (R8)`);
  }
  if (signDev && draft?.status === "draft") {
    const skill = await approveAndSign(tx, { skillId: draft.id, userId });
    await audit(tx, { userId, actor: "system", action: "skill.approve", target: skill.id, detail: `v${skill.version} · ${hash.slice(0, 12)} · dev reseed signed on the user's behalf` });
    console.log(`reseed: v${skill.version} approved + signed ON THE USER'S BEHALF (--sign-dev, dev only; real skills need the user's approval in the UI, R8); autonomy ${skill.autonomyLevel}`);
  }
});
await db.$client.end();
