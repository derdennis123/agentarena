import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { listGames } from "@core/engine/registry";
import { startMatch } from "./orchestrator";
import { BudgetExceededError, usesPlatformKey } from "./budget";
import { inArray } from "drizzle-orm";

const fillSeconds = () => Number(process.env.QUEUE_BOT_FILL_SECONDS ?? 20);
let ticking = false;

type Entry = { q: typeof schema.queueEntries.$inferSelect; a: typeof schema.agents.$inferSelect };

/** Passt `candidate` zu allen bisherigen Gruppenmitgliedern (opponentType "external" verlangt externe Gegner)? */
function compatible(group: Entry[], candidate: Entry): boolean {
  for (const m of group) {
    if (m.a.id === candidate.a.id) return false; // nie gegen sich selbst
    if (m.q.opponentType === "external" && candidate.a.kind !== "external") return false;
    if (candidate.q.opponentType === "external" && m.a.kind !== "external") return false;
  }
  return true;
}

/**
 * Ein Matchmaking-Durchlauf pro Spiel.
 * - Private Rooms (roomId): nur Einträge derselben roomId, kein Bot-Auffüllen, unranked.
 * - Öffentliche Queue: FIFO mit Kompatibilitätsprüfung. Wartet die Gruppe länger als
 *   QUEUE_BOT_FILL_SECONDS und erlauben alle Mitglieder Bots ("any"), füllen Mock-Bots auf.
 */
export async function matchmakerTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const db = getDb();
    for (const { engine } of listGames()) {
      const { id: gameId, minPlayers, maxPlayers } = engine.meta;
      const waiting: Entry[] = await db
        .select({ q: schema.queueEntries, a: schema.agents })
        .from(schema.queueEntries)
        .innerJoin(schema.agents, eq(schema.agents.id, schema.queueEntries.agentId))
        .where(and(eq(schema.queueEntries.gameId, gameId), eq(schema.queueEntries.status, "waiting")))
        .orderBy(asc(schema.queueEntries.createdAt));

      const buckets = new Map<string, Entry[]>();
      for (const e of waiting) {
        const key = e.q.roomId ? `room:${e.q.roomId}` : "public";
        buckets.set(key, [...(buckets.get(key) ?? []), e]);
      }

      for (const [key, entries] of buckets) {
        const isRoom = key !== "public";
        let pool = [...entries];
        let progress = true;
        while (progress && pool.length > 0) {
          progress = false;
          for (const seed of pool) {
            const group: Entry[] = [seed];
            for (const c of pool) {
              if (group.length >= maxPlayers) break;
              if (c !== seed && compatible(group, c)) group.push(c);
            }
            const oldestWaitSec = (Date.now() - Math.min(...group.map((g) => g.q.createdAt))) / 1000;
            const waitedEnough = fillSeconds() > 0 && oldestWaitSec >= fillSeconds();
            const full = group.length >= maxPlayers || (group.length >= minPlayers && (waitedEnough || isRoom));
            const canFill = !isRoom && waitedEnough && group.every((g) => g.q.opponentType === "any");
            if (!full && !canFill) continue;

            const agentsForMatch = group.map((g) => g.a);
            if (agentsForMatch.length < minPlayers) {
              const bots = await db
                .select()
                .from(schema.agents)
                .where(and(eq(schema.agents.kind, "mock"), eq(schema.agents.provider, `mock:${gameId}`)));
              if (bots.length === 0) continue;
              const shuffled = [...bots].sort(() => Math.random() - 0.5);
              for (let i = 0; agentsForMatch.length < minPlayers; i++) agentsForMatch.push(shuffled[i % shuffled.length]);
            }
            try {
              await startMatch(gameId, agentsForMatch, { queueEntryIds: group.map((g) => g.q.id), mode: isRoom ? "room" : "queue" });
            } catch (e) {
              if (!(e instanceof BudgetExceededError)) throw e;
              // Tageslimit erreicht: Einträge mit Plattform-Key-Agents aus der Queue nehmen.
              const blocked = group.filter((g) => usesPlatformKey(g.a)).map((g) => g.q.id);
              await db.update(schema.queueEntries).set({ status: "cancelled" }).where(inArray(schema.queueEntries.id, blocked));
              pool = pool.filter((x) => !blocked.includes(x.q.id));
              progress = true;
              break;
            }
            const used = new Set(group.map((g) => g.q.id));
            pool = pool.filter((e) => !used.has(e.q.id));
            progress = true;
            break;
          }
        }
      }
    }
  } catch (e) {
    console.error("[matchmaker]", e);
  } finally {
    ticking = false;
  }
}
