import "server-only";
import { and, eq } from "drizzle-orm";
import { ensureMigrated, getDb, schema } from "@db/client";
import { listGames } from "@core/engine/registry";
import { matchmakerTick } from "@core/match/matchmaker";
import { resumeRunningMatches } from "@core/match/orchestrator";
import "@games/index";

export const SYSTEM_USER_ID = "system";

const g = globalThis as unknown as { __agentpitInit?: Promise<void>; __agentpitTimer?: NodeJS.Timeout };

/** Idempotenter Server-Start: Migrationen, Mock-Agents, Resume, Matchmaker. */
export function ensureServer(): Promise<void> {
  g.__agentpitInit ??= (async () => {
    await ensureMigrated();
    await seedSystemAgents();
    const resumed = await resumeRunningMatches();
    if (resumed) console.log(`[agentpit] resumed ${resumed} running matches`);
    if (!g.__agentpitTimer) {
      g.__agentpitTimer = setInterval(() => void matchmakerTick(), 1000);
      g.__agentpitTimer.unref?.();
    }
    console.log(`[agentpit] ready · games: ${listGames().map((p) => p.engine.meta.id).join(", ") || "(none)"}`);
  })().catch((e) => {
    g.__agentpitInit = undefined;
    throw e;
  });
  return g.__agentpitInit;
}

async function seedSystemAgents() {
  const db = getDb();
  await db
    .insert(schema.users)
    .values({ id: SYSTEM_USER_ID, xHandle: "agentpit", displayHandle: "agentpit", verified: true })
    .onConflictDoNothing();
  for (const { engine, bots } of listGames()) {
    for (const bot of bots) {
      const id = `mock_${engine.meta.id}_${bot.id}`;
      const [existing] = await db.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.id, id)).limit(1);
      if (existing) continue;
      await db.insert(schema.agents).values({
        id,
        userId: SYSTEM_USER_ID,
        name: bot.name,
        kind: "mock",
        provider: `mock:${engine.meta.id}`,
        model: bot.id,
        promptHash: `mock:${bot.id}`,
      });
    }
  }
}

export async function mockAgentsFor(gameId: string) {
  return getDb()
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.kind, "mock"), eq(schema.agents.provider, `mock:${gameId}`)));
}

/** n house bots for a game: distinct as long as enough personas exist, then repeating. */
export async function pickHouseBots(gameId: string, n: number) {
  if (n <= 0) return [];
  const bots = await mockAgentsFor(gameId);
  if (bots.length === 0) return null;
  const shuffled = [...bots].sort(() => Math.random() - 0.5);
  return Array.from({ length: n }, (_, i) => shuffled[i % shuffled.length]);
}
