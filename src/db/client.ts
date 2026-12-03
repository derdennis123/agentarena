import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type DB = LibSQLDatabase<typeof schema>;

const g = globalThis as unknown as { __agentpitDb?: { client: Client; db: DB; ready?: Promise<void> } };

function init() {
  const url = process.env.DATABASE_URL ?? "file:./data/agentpit.db";
  if (url.startsWith("file:") && !url.includes(":memory:")) {
    fs.mkdirSync(path.dirname(url.slice("file:".length)), { recursive: true });
  }
  const client = createClient({ url });
  const db = drizzle(client, { schema });
  return { client, db };
}

export function getDb(): DB {
  g.__agentpitDb ??= init();
  return g.__agentpitDb.db;
}

/** Führt Migrationen einmal pro Prozess aus. */
export function ensureMigrated(): Promise<void> {
  g.__agentpitDb ??= init();
  const holder = g.__agentpitDb;
  holder.ready ??= (async () => {
    await holder.client.execute("PRAGMA journal_mode = WAL;").catch(() => {});
    await holder.client.execute("PRAGMA foreign_keys = ON;");
    await migrate(holder.db, { migrationsFolder: path.join(process.cwd(), "src/db/migrations") });
  })();
  return holder.ready;
}

export { schema };
