#!/usr/bin/env node
// Apply pending Drizzle migrations in ONE network round trip, on ONE named Neon branch.
//
// Why: drizzle-kit migrate sends each statement separately inside one transaction. From
// India to us-east-1 that is ~0.3 s per statement, so tables such as `events` stay locked
// for 20-30 s and live requests queue behind the lock. Here the whole batch (BEGIN, every
// pending file, the bookkeeping rows, COMMIT) is one simple-protocol query, so the locks
// are held only for the server-side execution time.
//
// Bookkeeping is identical to drizzle-kit's (drizzle.__drizzle_migrations: sha256 of the
// file, journal `when`), so `drizzle-kit migrate` afterwards sees nothing pending.
//
// Usage: node scripts/db-migrate-fast.mjs <endpoint-id> <expected-branch-id>
//   The endpoint host replaces the host in .env's DATABASE_URL (direct, not pooled).
//   Credentials are never printed. lock_timeout aborts (and rolls back) instead of waiting.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [endpoint, expectBranch] = process.argv.slice(2);
if (!endpoint || !expectBranch) {
  console.error("usage: node scripts/db-migrate-fast.mjs <endpoint-id> <expected-branch-id>");
  process.exit(2);
}
const envLine = fs.readFileSync(path.join(root, ".env"), "utf8").split("\n").filter((l) => l.startsWith("DATABASE_URL=")).pop();
if (!envLine) throw new Error("DATABASE_URL missing from .env");
const base = envLine.slice("DATABASE_URL=".length).replace(/^["']|["']$/g, "");
const url = base.replace(/@ep-[a-z0-9-]+?(-pooler)?\./, `@${endpoint}.`);

const sql = postgres(url, { max: 1, connect_timeout: 20, onnotice: () => {} });
try {
  const [{ b }] = await sql`select current_setting('neon.branch_id', true) as b`;
  if (b !== expectBranch) throw new Error(`REFUSING: connected to branch '${b}', expected '${expectBranch}'`);
  console.log(`✓ connected to ${b}`);

  await sql.unsafe(`CREATE SCHEMA IF NOT EXISTS drizzle;
    CREATE TABLE IF NOT EXISTS drizzle.__drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at bigint)`).simple();
  const [{ last }] = await sql`select coalesce(max(created_at), 0)::bigint as last from drizzle.__drizzle_migrations`;

  const dir = path.join(root, "infra/migrations");
  const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta/_journal.json"), "utf8"));
  const pending = journal.entries.filter((e) => BigInt(e.when) > BigInt(last));
  if (pending.length === 0) {
    console.log("nothing pending");
  } else {
    let batch = "BEGIN;\nSET LOCAL lock_timeout = '5s';\n";
    for (const e of pending) {
      const text = fs.readFileSync(path.join(dir, `${e.tag}.sql`), "utf8");
      const hash = crypto.createHash("sha256").update(text).digest("hex");
      batch += `-- ${e.tag}\n${text}\n;\nINSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ('${hash}', ${BigInt(e.when)});\n`;
    }
    batch += "COMMIT;";
    console.log(`applying ${pending.map((e) => e.tag).join(", ")} in one round trip…`);
    const t0 = Date.now();
    await sql.unsafe(batch).simple();
    console.log(`✓ applied in ${Date.now() - t0} ms (round trip included)`);
  }
} finally {
  await sql.end();
}
