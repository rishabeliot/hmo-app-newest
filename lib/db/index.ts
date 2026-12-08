import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { client: postgres.Sql | undefined };

const client =
  globalForDb.client ??
  postgres(process.env.DATABASE_URL!, {
    // DB is in us-east-1; each round trip from India is ~300 ms and a new connection ~2.4 s.
    // max > 1 lets Promise.all queries run in parallel instead of queueing on one connection;
    // a longer idle_timeout avoids a reconnect while a user is fetching their OTP email.
    max: 5,
    idle_timeout: 300,
    // Keep prepared statements (the default): measured from India, a repeated query is one
    // round trip (~0.3 s) prepared vs two (~0.9 s) with prepare: false.
    connect_timeout: 10,
  });

if (process.env.NODE_ENV !== "production") globalForDb.client = client;

export const db = drizzle(client, { schema });
export * from "./schema";
export * from "./schema.types";
