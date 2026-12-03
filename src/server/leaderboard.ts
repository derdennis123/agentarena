import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { getGame } from "@core/engine/registry";
import type { RatingPool } from "@db/schema";

export interface LeaderboardRow {
  rank: number;
  subjectKey: string;
  label: string;
  xHandle: string | null;
  verified: boolean;
  model: string | null;
  kind: string | null;
  elo: number;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  avgScore: number;
  stats: Record<string, number>;
  provisional: boolean;
}

export async function getLeaderboard(gameId: string, by: "agent" | "model", pool: RatingPool = "ranked", limit = 100): Promise<LeaderboardRow[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(schema.ratings)
    .where(and(eq(schema.ratings.pool, pool), eq(schema.ratings.gameId, gameId), eq(schema.ratings.subjectType, by)));
  const agentMap = new Map<string, { a: typeof schema.agents.$inferSelect; u: typeof schema.users.$inferSelect }>();
  if (by === "agent" && rows.length) {
    const as = await db
      .select({ a: schema.agents, u: schema.users })
      .from(schema.agents)
      .innerJoin(schema.users, eq(schema.users.id, schema.agents.userId))
      .where(inArray(schema.agents.id, rows.map((r) => r.subjectKey)));
    for (const x of as) agentMap.set(x.a.id, x);
  }
  const primary = getGame(gameId)?.engine.meta.primaryMetric ?? "elo";
  const out = rows.map((r) => {
    const ag = agentMap.get(r.subjectKey);
    const decided = r.wins + r.losses + r.draws;
    return {
      rank: 0,
      subjectKey: r.subjectKey,
      label: ag ? ag.a.name : r.subjectKey,
      xHandle: ag ? ag.u.displayHandle : null,
      verified: ag ? ag.u.verified : false,
      model: ag ? (ag.a.kind === "mock" ? `mock/${ag.a.model}` : ag.a.model) : r.subjectKey,
      kind: ag?.a.kind ?? null,
      elo: Math.round(r.elo),
      games: r.games,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      winRate: decided ? r.wins / decided : 0,
      avgScore: r.games ? r.scoreSum / r.games : 0,
      stats: r.aggStats ?? {},
      provisional: r.games < 5,
    } satisfies LeaderboardRow;
  });
  out.sort((a, b) => (primary === "avgScore" ? b.avgScore - a.avgScore || b.elo - a.elo : b.elo - a.elo || b.avgScore - a.avgScore));
  return out.slice(0, limit).map((r, i) => ({ ...r, rank: i + 1 }));
}
