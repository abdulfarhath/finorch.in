/**
 * pnpm --filter @orchesh/db run reseed-skill -- <user email> [--sign-dev]
 *
 * Dev tool: writes the current REG-01 seed files (packages/db/seed/reg01) as a NEW version of the user's
 * GST › Registration skill, through the normal path (writeSkillVersion: zod + cross-file checks, content hash,
 * canonical bytes in the BlobStore). The version is left as a draft for the user to approve (R8). Running it
 * again with the same files writes nothing.
 *
 * --sign-dev: also approves and signs the draft ON THE USER'S BEHALF, as the dev seed does for the demo user (A-52).
 * Dev only: refused unless KEY_PROVIDER=local. Logged here and in the audit log. A real user approves in the UI.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { zFieldmap, zGates, zRecipe } from "@orchesh/shared";
import { audit } from "./audit.ts";
import { createDb, withUser } from "./client.ts";
import { agents, skillFiles, skills, subagents, users } from "./schema.ts";
import { approveAndSign, canonicalJson, contentHash, writeSkillVersion } from "./skills.ts";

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

const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
if (!user) throw new Error("user not found");
const userId = user.id;

// DATABASE_URL is the owner role, which RLS does not filter: every read below names the user explicitly.
await withUser(db, userId, async (tx) => {
  const [sub] = await tx.select({ id: subagents.id }).from(subagents).innerJoin(agents, eq(agents.id, subagents.agentId))
    .where(and(eq(subagents.userId, userId), eq(agents.slug, "gst"), eq(subagents.slug, "registration")));
  if (!sub) throw new Error("the user has no GST › Registration sub-agent");

  // ── the skill version ──
  // Compare the 3 base files only: a version may carry the owner's rules.json (inherited) or a goal.json, which are not part of the seed.
  const versions = await tx.select().from(skills).where(and(eq(skills.userId, userId), eq(skills.subagentId, sub.id)));
  let same: (typeof versions)[number] | undefined;
  for (const v of versions) {
    const files = (await tx.select({ path: skillFiles.path, sha256: skillFiles.sha256 }).from(skillFiles).where(eq(skillFiles.skillId, v.id)))
      .filter((f) => f.path !== "rules.json" && f.path !== "goal.json"); // D-goal1: goal.json is not part of the seed either
    if (contentHash(files) === hash) { same = v; break; }
  }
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
    console.log(`reseed: v${skill.version} approved + signed ON THE USER'S BEHALF (--sign-dev, dev only; real skills need the user's approval in the UI, R8)`);
  }
});
await db.$client.end();
