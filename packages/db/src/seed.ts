/**
 * pnpm db:seed — demo data for local dev. Canary values only (packages/shared/src/canary.ts), never real data.
 * 1 demo user, 4 agents with sub-agents, 5 synthetic clients (PII in pii_vault as ciphertext),
 * GST domain rule = human. Skills are not seeded here (B8.3 writes the REG-01 seed skill).
 * The demo user gets an email + password login (DEMO_PASSWORD, printed below, dev only) and no MFA.
 * Idempotent: does nothing when the demo user exists.
 */
import { randomBytes, scrypt } from "node:crypto";
import { eq } from "drizzle-orm";
import { CANARY, CANARY_CLIENTS, type CanaryClient } from "@orchesh/shared";
import { encrypt, keyProviderFromEnv } from "@orchesh/vault";
import { createDb, withUser } from "./client.ts";
import { accounts, agents, clientFields, clients, consents, piiVault, rules, subagents, users } from "./schema.ts";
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

const AGENTS = [
  {
    name: "GST Agent", slug: "gst", colour: "teal", icon: "landmark", keywords: ["gst", "gstin", "reg-01", "tax"],
    subs: [{
      name: "Registration (REG-01)", slug: "registration",
      keywords: ["registration", "register", "reg-01", "new gstin"],
      examples: ["Register Canary One Traders for GST", "File REG-01 for this client"],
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

    for (const a of AGENTS) {
      const [agent] = await tx.insert(agents).values({
        userId, name: a.name, slug: a.slug, colour: a.colour, icon: a.icon, keywords: a.keywords,
      }).returning({ id: agents.id });
      await tx.insert(subagents).values(a.subs.map((s) => ({ userId, agentId: agent!.id, ...s })));
    }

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
  });
  console.log("seed: demo user, 4 agents, 5 canary clients, GST rule = human");
  console.log(`seed: sign in as ${CANARY.CANARY_DEMO_USER_EMAIL} / ${DEMO_PASSWORD} (dev only)`);
}
await db.$client.end();
