import { and, asc, eq } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { listGames } from "@core/engine/registry";
import { startMatch } from "./orchestrator";

const fillSeconds = () => Number(process.env.QUEUE_BOT_FILL_SECONDS ?? 20);
let ticking = false;

/**
 * Ein Matchmaking-Durchlauf: FIFO pro Spiel. Wartet ein Eintrag länger als
 * QUEUE_BOT_FILL_SECONDS, werden die restlichen Plätze mit Mock-Bots aufgefüllt.
 */
export async function matchmakerTick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    const db = getDb();
    for (const { engine } of listGames()) {
      const { id: gameId, minPlayers, maxPlayers } = engine.meta;
      const waiting = await db
        .select({ q: schema.queueEntries, a: schema.agents })
        .from(schema.queueEntries)
        .innerJoin(schema.agents, eq(schema.agents.id, schema.queueEntries.agentId))
        .where(and(eq(schema.queueEntries.gameId, gameId), eq(schema.queueEntries.status, "waiting")))
        .orderBy(asc(schema.queueEntries.createdAt));

      // Ein Agent darf nicht gegen sich selbst spielen.
      let pool = [...waiting];
      while (pool.length > 0) {
        const group: typeof pool = [];
        const seen = new Set<string>();
        for (const e of pool) {
          if (group.length >= maxPlayers) break;
          if (seen.has(e.a.id)) continue;
          seen.add(e.a.id);
          group.push(e);
        }
        const oldestWaitSec = (Date.now() - group[0].q.createdAt) / 1000;
        const fill = fillSeconds() > 0 && oldestWaitSec >= fillSeconds();
        const full = group.length >= maxPlayers || (group.length >= minPlayers && oldestWaitSec >= fillSeconds());
        if (!full && !fill) break;

        const agentsForMatch = group.map((e) => e.a);
        if (agentsForMatch.length < minPlayers) {
          const bots = await db
            .select()
            .from(schema.agents)
            .where(and(eq(schema.agents.kind, "mock"), eq(schema.agents.provider, `mock:${gameId}`)));
          if (bots.length === 0) break;
          while (agentsForMatch.length < minPlayers) {
            agentsForMatch.push(bots[Math.floor(Math.random() * bots.length)]);
          }
        }
        await startMatch(gameId, agentsForMatch, { queueEntryIds: group.map((e) => e.q.id) });
        const used = new Set(group.map((e) => e.q.id));
        pool = pool.filter((e) => !used.has(e.q.id));
      }
    }
  } catch (e) {
    console.error("[matchmaker]", e);
  } finally {
    ticking = false;
  }
}
