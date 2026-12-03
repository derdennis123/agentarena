import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

export type DB = LibSQLDatabase<typeof schema>;

/**
 * libsql wartet auf SQLite-Locks *synchron* (blockiert den Event-Loop). Schreibt eine
 * zweite Verbindung, während eine interaktive Transaktion offen ist, kann diese nie
 * committen → Deadlock bis zum Busy-Timeout. Darum serialisieren wir Schreibzugriffe und
 * Transaktionen über einen async Mutex. Lesezugriffe laufen dank WAL ungehindert.
 * Regel: innerhalb von db.transaction() immer `tx` verwenden, nie getDb().
 */
function serializeWrites(client: Client): Client {
  let tail: Promise<void> = Promise.resolve();
  const lock = (): Promise<() => void> => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const prev = tail;
    tail = prev.then(() => held);
    return prev.then(() => {
      let done = false;
      return () => {
        if (!done) {
          done = true;
          release();
        }
      };
    });
  };
  const isRead = (stmt: unknown) => {
    const sql = typeof stmt === "string" ? stmt : (stmt as { sql?: string })?.sql ?? "";
    return /^\s*(select|pragma\s+\w+\s*$|with\s[\s\S]*\bselect\b(?![\s\S]*\b(insert|update|delete)\b))/i.test(sql);
  };
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop === "transaction") {
        return async (...args: Parameters<Client["transaction"]>) => {
          const release = await lock();
          try {
            const tx = await target.transaction(...args);
            return new Proxy(tx, {
              get(t, p, r) {
                const v = Reflect.get(t, p, r);
                if (typeof v !== "function") return v;
                if (p === "commit" || p === "rollback") {
                  return async (...a: unknown[]) => {
                    try {
                      return await (v as (...x: unknown[]) => Promise<unknown>).apply(t, a);
                    } finally {
                      release();
                    }
                  };
                }
                if (p === "close") {
                  return (...a: unknown[]) => {
                    try {
                      return (v as (...x: unknown[]) => unknown).apply(t, a);
                    } finally {
                      release();
                    }
                  };
                }
                return v.bind(t);
              },
            });
          } catch (e) {
            release();
            throw e;
          }
        };
      }
      if (prop === "execute" || prop === "batch" || prop === "executeMultiple" || prop === "migrate") {
        const fn = Reflect.get(target, prop, receiver) as (...a: unknown[]) => Promise<unknown>;
        return async (...args: unknown[]) => {
          if (prop === "execute" && isRead(args[0])) return fn.apply(target, args);
          const release = await lock();
          try {
            return await fn.apply(target, args);
          } finally {
            release();
          }
        };
      }
      const v = Reflect.get(target, prop, receiver);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
}

const g = globalThis as unknown as { __agentpitDb?: { client: Client; db: DB; ready?: Promise<void> } };

function init() {
  const url = process.env.DATABASE_URL ?? "file:./data/agentpit.db";
  if (url.startsWith("file:") && !url.includes(":memory:")) {
    fs.mkdirSync(path.dirname(url.slice("file:".length)), { recursive: true });
  }
  // SQLite kennt nur einen Writer. Jede Pool-Verbindung (auch die von Transaktionen)
  // wartet per Busy-Timeout auf den Lock statt sofort mit SQLITE_BUSY zu scheitern.
  const client = serializeWrites(createClient({ url, timeout: 10_000 }));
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
