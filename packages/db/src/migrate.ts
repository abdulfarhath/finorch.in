/** pnpm db:migrate — runs ./migrations as the owner role, then sets the app and jobs role passwords. */
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const need = (name: string): string => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set (see .env.example)`);
  return v;
};

const client = new pg.Client({ connectionString: need("DATABASE_URL") });
await client.connect();
try {
  await migrate(drizzle(client), { migrationsFolder: resolve(import.meta.dirname, "../migrations") });
  for (const [role, env] of [["orchesh_app", "APP_DATABASE_URL"], ["orchesh_jobs", "JOBS_DATABASE_URL"]] as const) {
    const password = decodeURIComponent(new URL(need(env)).password);
    await client.query(`ALTER ROLE ${role} LOGIN PASSWORD ${client.escapeLiteral(password)}`);
  }
  console.log("migrations applied");
} finally {
  await client.end();
}
