/**
 * pnpm db:seed — demo data for local dev (FX1.4). Canary values only (packages/shared/src/canary.ts), never real data.
 *
 * - demo user (CANARY.CANARY_DEMO_USER_EMAIL, used by the dev login bypass), monthly token limit 2,000,000;
 * - officers gst, shopping, reports, hr with the soldiers of pre-cleanup-2026-12-06:archive/design-old/screens/Officers.html;
 * - GST › Registration with the REG-01 saved steps in the v3 format (`value: "session.x"`, `by`), approved and
 *   signed for the demo user (dev only);
 * - one demo work session holding canary client 1's values as session values (encrypted in pii_vault);
 * - site rules: gst.gov.in = human (gates stay the user's), www.myntra.com and myntra.com = allow (confirmed).
 *
 * Re-runnable: an existing demo user keeps its login, API key and paired devices; its officers, soldiers, skills,
 * rules, sessions, runs and chats are replaced.
 */
import { randomBytes, scrypt } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq, sql } from "drizzle-orm";
import { CANARY, CANARY_CLIENTS, isSessionValueName } from "@orchesh/shared";
import { audit } from "./audit.ts";
import { createDb, withUser, type Tx } from "./client.ts";
import { accounts, agents, rules, subagents, users } from "./schema.ts";
import { approveAndSign, writeSkillVersion } from "./skills.ts";
import { uuidv7 } from "./uuidv7.ts";
import { createWorkSession } from "./work-sessions.ts";
import { putProfileValue } from "./run-values.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
const db = createDb(url);

// Dev-only password for the canary demo user. Never used outside local dev.
const DEMO_PASSWORD = "orchesh-demo-dev";
const SETTINGS = { monthlyTokenLimit: 2_000_000, alertPct: 80, sessionRetentionDays: 90 };

/** Same format as better-auth's hashPassword (@better-auth/utils/password): scrypt N=16384 r=16 p=1, "salt:key" hex. */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await new Promise<Buffer>((ok, fail) =>
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 },
      (err, k) => (err ? fail(err) : ok(k))));
  return `${salt}:${key.toString("hex")}`;
}

// A relative LOCAL_BLOB_DIR resolves against the repo root in packages/vault, so seed and app share one folder.

/** REG-01 seed skill files (B8.3). writeSkillVersion zod-checks them and runs the cross-file checks. */
const REG01 = Object.fromEntries(["recipe.json", "fieldmap.json", "gates.json"].map((f) =>
  [f, JSON.parse(readFileSync(new URL(`../seed/reg01/${f}`, import.meta.url), "utf8")) as unknown]));

// Officers and soldiers as in pre-cleanup-2026-12-06:archive/design-old/screens/Officers.html (4 officers, 8 soldiers). Colour = officer palette.
// Examples go to the AI: no canary value in them (a canary blocks the call).
const AGENTS = [
  {
    name: "gst", slug: "gst", colour: "gst", icon: "landmark", keywords: ["gst", "gstin", "reg-01", "gstr", "lut", "tax"],
    subs: [
      { name: "Registration", slug: "registration", keywords: ["registration", "register", "reg-01", "new gstin"], examples: ["Register a new business for GST", "File REG-01"] },
      { name: "GSTR-3B", slug: "gstr-3b", keywords: ["gstr-3b", "3b", "monthly return"], examples: ["File GSTR-3B for last month"] },
      { name: "LUT renewal", slug: "lut-renewal", keywords: ["lut", "letter of undertaking", "export"], examples: ["Renew the LUT for this year"] },
    ],
  },
  {
    name: "shopping", slug: "shopping", colour: "shopping", icon: "shopping-cart", keywords: ["buy", "order", "purchase", "cart"],
    subs: [
      { name: "Reorder supplies", slug: "reorder-supplies", keywords: ["supplies", "stationery", "reorder"], examples: ["Reorder printer paper"] },
      { name: "Price check", slug: "price-check", keywords: ["price", "compare", "cheapest"], examples: ["Check the price of a pant on myntra"] },
    ],
  },
  {
    name: "reports", slug: "reports", colour: "reports", icon: "file-bar-chart", keywords: ["report", "summary", "export"],
    subs: [
      { name: "Monthly export", slug: "monthly-export", keywords: ["monthly", "export"], examples: ["Make the monthly export"] },
      { name: "Usage summary", slug: "usage-summary", keywords: ["usage", "tokens", "summary"], examples: ["Summarise this month's usage"] },
    ],
  },
  {
    name: "hr", slug: "hr", colour: "hr", icon: "users", keywords: ["hr", "payroll", "staff", "leave"],
    subs: [{ name: "Leave register", slug: "leave-register", keywords: ["leave", "register", "attendance"], examples: ["Update the leave register"] }],
  },
];

/** Canary client 1 as v3 session values: `address.city` -> `session.address_city`. */
const DEMO_VALUES = Object.entries(CANARY_CLIENTS[0]!)
  .filter(([k, v]) => k !== "ref" && typeof v === "string" && v.length > 0)
  .map(([k, v]) => ({ name: `session.${k.replace(/\./g, "_")}`, value: v as string }))
  .filter((v) => isSessionValueName(v.name));

/** Deletes the demo user's domain data, children first. Login, API key and devices stay. Owner role: filter by user. */
async function resetDemoData(tx: Tx, userId: string) {
  const del = (t: string) => tx.execute(sql`delete from ${sql.identifier(t)} where user_id = ${userId}`);
  await tx.execute(sql`update ai_usage set run_id = null, session_id = null where user_id = ${userId}`);
  for (const t of ["evidence", "gate_events", "run_steps", "run_values", "profile_values", "chat_values", "runs", "session_values", "session_files", "pii_vault", "teach_sessions",
    "work_sessions", "messages", "chats", "resolver_cache", "order_phrasings", "skill_files", "skills", "subagents", "agents", "rules"]) await del(t);
}

const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, CANARY.CANARY_DEMO_USER_EMAIL));
const userId = existing?.id ?? uuidv7();
await withUser(db, userId, async (tx) => {
  if (existing) {
    await tx.update(users).set({ settings: SETTINGS }).where(eq(users.id, userId));
    await resetDemoData(tx, userId);
  } else {
    await tx.insert(users).values({ id: userId, email: CANARY.CANARY_DEMO_USER_EMAIL, name: "Demo User", emailVerified: true, settings: SETTINGS });
    await tx.insert(accounts).values({
      userId, accountId: userId, providerId: "credential", password: await hashPassword(DEMO_PASSWORD),
    });
  }

  let registrationId: string | undefined;
  for (const a of AGENTS) {
    const [agent] = await tx.insert(agents).values({
      userId, name: a.name, slug: a.slug, colour: a.colour, icon: a.icon, keywords: a.keywords,
    }).returning({ id: agents.id });
    const subs = await tx.insert(subagents).values(a.subs.map((s) => ({ userId, agentId: agent!.id, ...s })))
      .returning({ id: subagents.id, slug: subagents.slug });
    if (a.slug === "gst") registrationId = subs.find((s) => s.slug === "registration")?.id;
  }
  if (!registrationId) throw new Error("seed: gst › Registration soldier missing");

  // GST portal: the human does it (gates are always the user's, R4; government portal, R11).
  // myntra: the owner's test site, confirmed so the first training run needs no rule step (CARRY_OVER §3).
  const now = new Date();
  await tx.insert(rules).values([
    { userId, domain: "gst.gov.in", action: "*", verdict: "human", excerpts: ["Seed default: government portal, the user does every gate."] },
    { userId, domain: "www.myntra.com", action: "*", verdict: "allow", excerpts: ["Seed: owner's test site (CARRY_OVER §3)."], approvedBy: userId, approvedAt: now },
    { userId, domain: "myntra.com", action: "*", verdict: "allow", excerpts: ["Seed: owner's test site (CARRY_OVER §3)."], approvedBy: userId, approvedAt: now },
  ]);

  // REG-01 v3 saved steps for gst › Registration, written against the simulator pages (domain localhost).
  // shortcut: the dev seed approves and signs on the demo user's behalf; the product needs the user's approve click in the UI (R8) — upgrade: seed a draft and let the user approve it in the Teach diff view
  const draft = await writeSkillVersion(tx, { userId, subagentId: registrationId, files: REG01 });
  const skill = await approveAndSign(tx, { skillId: draft.id, userId });
  await audit(tx, {
    userId, actor: "system", action: "skill.approve", target: skill.id,
    detail: `v${skill.version} · ${skill.contentHash.slice(0, 12)} · dev seed signed for the demo user`,
  });

  // One demo work session; the canary values are the demo user's PROFILE values (CORE2-1: a run reads its own values,
  // then the profile's; encrypted, only the typing-time read decrypts them).
  const session = await createWorkSession(tx, { userId, title: "Demo session: GST registration" });
  for (const v of DEMO_VALUES) await putProfileValue(tx, { userId, name: v.name, value: v.value, source: "you" });
  await audit(tx, { userId, actor: "system", action: "session.seed", target: session.id, detail: `${DEMO_VALUES.length} canary values` });
});
console.log(`seed: demo user ${existing ? "reset" : "created"}; 4 officers, 8 soldiers; rules gst.gov.in = human, myntra = allow`);
console.log("seed: gst › Registration REG-01 v3 steps approved + signed ON THE DEMO USER'S BEHALF (dev seed only; real skills need the user's approval in the UI, R8)");
console.log(`seed: demo session with ${DEMO_VALUES.length} canary values`);
if (!existing) console.log(`seed: sign in as ${CANARY.CANARY_DEMO_USER_EMAIL} / ${DEMO_PASSWORD} (dev only)`);
await db.$client.end();
