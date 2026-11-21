/**
 * pnpm db:seed — demo data for local dev. Canary values only (packages/shared/src/canary.ts), never real data.
 * 1 demo user, 4 agents with sub-agents, 5 synthetic clients (PII in pii_vault as ciphertext),
 * GST domain rule = human, and the REG-01 seed skill (packages/db/seed/reg01, B8.3) under GST › Registration,
 * approved and signed for the demo user at autonomy `suggest`.
 * The demo user gets an email + password login (DEMO_PASSWORD, printed below, dev only) and no MFA.
 * Idempotent: does nothing when the demo user exists.
 */
import { randomBytes, scrypt } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { CANARY, CANARY_CLIENTS, type CanaryClient, zAutonomy } from "@orchesh/shared";
import { encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { audit } from "./audit.ts";
import { createDb, withUser } from "./client.ts";
import { accounts, agents, clientFields, clients, consents, piiVault, rules, skills, subagents, users } from "./schema.ts";
import { approveAndSign, writeSkillVersion } from "./skills.ts";
import { uuidv7 } from "./uuidv7.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
const db = createDb(url);

// Dev-only password for the canary demo user. Never used outside local dev.
const DEMO_PASSWORD = "orchesh-demo-dev";

/** Same format as better-auth's hashPassword (@better-auth/utils/password): scrypt N=16384 r=16 p=1, "salt:key" hex. */
async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const key = await new Promise<Buffer>((ok, fail) =>
    scrypt(password.normalize("NFKC"), salt, 64, { N: 16384, r: 16, p: 1, maxmem: 128 * 16384 * 16 * 2 },
      (err, k) => (err ? fail(err) : ok(k))));
  return `${salt}:${key.toString("hex")}`;
}
const kp = keyProviderFromEnv();

// A relative LOCAL_BLOB_DIR resolves against the repo root in packages/vault, so seed and app share one folder.

/** REG-01 seed skill files (B8.3). writeSkillVersion zod-checks them and runs the cross-file checks. */
const REG01 = Object.fromEntries(["recipe.json", "fieldmap.json", "gates.json"].map((f) =>
  [f, JSON.parse(readFileSync(new URL(`../seed/reg01/${f}`, import.meta.url), "utf8")) as unknown]));

const AGENTS = [
  {
    name: "GST Agent", slug: "gst", colour: "teal", icon: "landmark", keywords: ["gst", "gstin", "reg-01", "tax"],
    subs: [{
      name: "Registration (REG-01)", slug: "registration",
      keywords: ["registration", "register", "reg-01", "new gstin"],
      examples: ["Register a new client for GST", "File REG-01 for this client"], // no client name here: examples go to the AI, and a canary name blocks the call (found in the first real run)
    }],
  },
  {
    name: "Shopping", slug: "shopping", colour: "amber", icon: "shopping-cart", keywords: ["buy", "order", "purchase"],
    subs: [{ name: "Office supplies order", slug: "office-supplies", keywords: ["supplies", "stationery"], examples: ["Order printer paper"] }],
  },
  {
    name: "Reports", slug: "reports", colour: "violet", icon: "file-bar-chart", keywords: ["report", "summary"],
    subs: [{ name: "Monthly client summary", slug: "monthly-summary", keywords: ["monthly", "summary"], examples: ["Make the monthly summary"] }],
  },
  {
    name: "HR", slug: "hr", colour: "rose", icon: "users", keywords: ["hr", "payroll", "staff", "leave"],
    subs: [{ name: "Payslip download", slug: "payslips", keywords: ["payslip", "salary"], examples: ["Download this month's payslips"] }],
  },
];

/** Fields kept as plain values (not personal data). Every other field goes to the vault. */
const PLAIN = new Set<keyof CanaryClient>(["constitution", "address.city", "address.state", "address.pin", "bank.ifsc"]);
const KIND: Record<string, string> = {
  Proprietorship: "proprietor", Partnership: "partnership", "Private Limited Company": "company",
};

const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, CANARY.CANARY_DEMO_USER_EMAIL));
if (existing.length) {
  console.log("seed: demo user exists, nothing to do");
} else {
  const userId = uuidv7();
  await withUser(db, userId, async (tx) => {
    await tx.insert(users).values({ id: userId, email: CANARY.CANARY_DEMO_USER_EMAIL, name: "Demo User", emailVerified: true });
    await tx.insert(accounts).values({
      userId, accountId: userId, providerId: "credential", password: await hashPassword(DEMO_PASSWORD),
    });

    let registrationId: string | undefined;
    for (const a of AGENTS) {
      const [agent] = await tx.insert(agents).values({
        userId, name: a.name, slug: a.slug, colour: a.colour, icon: a.icon, keywords: a.keywords,
      }).returning({ id: agents.id });
      const subs = await tx.insert(subagents).values(a.subs.map((s) => ({ userId, agentId: agent!.id, ...s })))
        .returning({ id: subagents.id, slug: subagents.slug });
      if (a.slug === "gst") registrationId = subs.find((s) => s.slug === "registration")?.id;
    }
    if (!registrationId) throw new Error("seed: GST › Registration sub-agent missing");

    for (const [i, c] of CANARY_CLIENTS.entries()) {
      const [client] = await tx.insert(clients).values({
        userId, displayName: `Canary client ${i + 1}`, kind: KIND[c.constitution] ?? "other", notes: "CANARY synthetic client",
      }).returning({ id: clients.id });
      const clientId = client!.id;

      for (const key of Object.keys(c) as (keyof CanaryClient)[]) {
        if (key === "ref") continue;
        const field = `client.${key}`;
        if (PLAIN.has(key)) {
          await tx.insert(clientFields).values({ userId, clientId, field, plainValue: c[key], valid: true });
          continue;
        }
        const token = uuidv7();
        const sealed = await encrypt(kp, c[key], token);
        await tx.insert(piiVault).values({ userId, token, clientId, piiType: key, ...sealed });
        await tx.insert(clientFields).values({ userId, clientId, field, vaultToken: token, valid: true });
      }

      // Client 5 has no consent, so a run for it is blocked (docs/10: run blocked without consent).
      if (i < 4) await tx.insert(consents).values({ userId, clientId, version: "v1", signedAt: new Date() });
    }

    // GST portal: human does it until a rule says otherwise (R9, R11).
    await tx.insert(rules).values({
      userId, domain: "gst.gov.in", action: "*", verdict: "human",
      excerpts: ["Seed default: government portal, no legal opinion yet (A-01)."],
    });

    // REG-01 seed skill v1 for GST › Registration, written against the simulator pages (domain localhost).
    // shortcut: the dev seed approves and signs on the demo user's behalf; the product needs the user's approve click in the UI (R8) — upgrade: seed a draft and let the user approve it in the Teach diff view
    const draft = await writeSkillVersion(tx, { userId, subagentId: registrationId, files: REG01 });
    const skill = await approveAndSign(tx, { skillId: draft.id, userId });
    // New skills start at suggest (docs/05); set it explicitly so the seed never depends on the column default.
    await tx.update(skills).set({ autonomyLevel: zAutonomy.enum.suggest }).where(eq(skills.id, skill.id));
    await audit(tx, {
      userId, actor: "system", action: "skill.approve", target: skill.id,
      detail: `v${skill.version} · ${skill.contentHash.slice(0, 12)} · dev seed signed for the demo user`,
    });
  });
  console.log("seed: demo user, 4 agents, 5 canary clients, GST rule = human");
  console.log("seed: REG-01 skill v1 approved + signed ON THE DEMO USER'S BEHALF (dev seed only; real skills need the user's approval in the UI, R8), autonomy suggest");
  console.log(`seed: sign in as ${CANARY.CANARY_DEMO_USER_EMAIL} / ${DEMO_PASSWORD} (dev only)`);
}
await db.$client.end();
