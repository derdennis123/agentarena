import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb, schema, type DB } from "@db/client";
import type { RatingPool } from "@db/schema";
import { getGame } from "@core/engine/registry";
import type { GameResult, Seat } from "@core/engine/types";
import { computeDeltas, DEFAULT_ELO, outcomeOf, type RatedPlayer } from "@core/elo/elo";
import { modelKey } from "@core/llm/models";

type AgentRow = typeof schema.agents.$inferSelect;
type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
type Conn = DB | Tx;

export function agentModelKey(a: Pick<AgentRow, "kind" | "model" | "provider">): string {
  if (a.kind === "mock") return `mock/${a.model}`;
  if (a.kind === "external") return a.model.includes("/") ? a.model : `external/${a.model}`;
  return modelKey(a.provider, a.model);
}

/** Wertungsregel: nur öffentliche Queue, keine Mock-Bots, mindestens zwei verschiedene User. */
export function isRankedMatch(mode: string, agents: Pick<AgentRow, "kind" | "userId">[]): boolean {
  return mode === "queue" && agents.every((a) => a.kind !== "mock") && new Set(agents.map((a) => a.userId)).size === agents.length;
}

export const poolsFor = (ranked: boolean): RatingPool[] => (ranked ? ["ranked", "all"] : ["all"]);

async function loadRatings(db: Conn, pool: RatingPool, gameId: string, type: "agent" | "model", keys: string[]) {
  if (keys.length === 0) return new Map<string, typeof schema.ratings.$inferSelect>();
  const rows = await db
    .select()
    .from(schema.ratings)
    .where(and(eq(schema.ratings.pool, pool), eq(schema.ratings.gameId, gameId), eq(schema.ratings.subjectType, type), inArray(schema.ratings.subjectKey, keys)));
  return new Map(rows.map((r) => [r.subjectKey, r]));
}

export async function currentAgentElo(db: Conn, pool: RatingPool, gameId: string, agentIds: string[]) {
  const m = await loadRatings(db, pool, gameId, "agent", agentIds);
  return new Map(agentIds.map((id) => [id, m.get(id)?.elo ?? DEFAULT_ELO]));
}

function mergeStats(base: Record<string, number>, add: Record<string, number | boolean>) {
  const out = { ...base };
  for (const [k, v] of Object.entries(add)) out[k] = (out[k] ?? 0) + (typeof v === "boolean" ? (v ? 1 : 0) : v);
  return out;
}

/**
 * Schreibt Elo + Aggregate für alle Pools des Matches. Gibt pro Seat die Agent-Elo
 * vor/nach dem Match im "Anzeige-Pool" zurück (ranked, falls gewertet, sonst all).
 */
export async function applyRatings(
  tx: Conn,
  p: { gameId: string; teamBased: boolean; seats: [Seat, Pick<AgentRow, "id" | "kind" | "model" | "provider">][]; result: GameResult; ranked: boolean },
): Promise<Record<Seat, { before: number; after: number }>> {
  const display: Record<Seat, { before: number; after: number }> = {};
  const displayPool: RatingPool = p.ranked ? "ranked" : "all";
  for (const pool of poolsFor(p.ranked)) {
    for (const subjectType of ["agent", "model"] as const) {
      const keyOf = (a: (typeof p.seats)[number][1]) => (subjectType === "agent" ? a.id : agentModelKey(a));
      const keys = p.seats.map(([, a]) => keyOf(a));
      // Gleicher Subject mehrfach im Match (Self-Play, gleiches Modell) → kein Elo, nur Stats.
      const distinct = new Set(keys).size === keys.length;
      const existing = await loadRatings(tx, pool, p.gameId, subjectType, keys);
      const players: RatedPlayer[] = p.seats.map(([seat, a]) => ({
        seat,
        elo: existing.get(keyOf(a))?.elo ?? DEFAULT_ELO,
        games: existing.get(keyOf(a))?.games ?? 0,
        placement: p.result.placements[seat],
        team: p.result.teams?.[seat],
      }));
      const deltas = distinct ? computeDeltas(players, p.teamBased) : {};
      const acc = new Map<string, typeof schema.ratings.$inferInsert>();
      for (const [seat, a] of p.seats) {
        const key = keyOf(a);
        const prev = acc.get(key) ?? existing.get(key) ?? { pool, subjectType, subjectKey: key, gameId: p.gameId, elo: DEFAULT_ELO, games: 0, wins: 0, losses: 0, draws: 0, scoreSum: 0, aggStats: {} };
        const outcome = outcomeOf(seat, players);
        const next = {
          ...prev,
          pool,
          elo: (prev.elo ?? DEFAULT_ELO) + (deltas[seat] ?? 0),
          games: (prev.games ?? 0) + 1,
          wins: (prev.wins ?? 0) + (distinct && outcome === "win" ? 1 : 0),
          losses: (prev.losses ?? 0) + (distinct && outcome === "loss" ? 1 : 0),
          draws: (prev.draws ?? 0) + (distinct && outcome === "draw" ? 1 : 0),
          scoreSum: (prev.scoreSum ?? 0) + (p.result.scores[seat] ?? 0),
          aggStats: mergeStats(prev.aggStats ?? {}, p.result.stats[seat] ?? {}),
          updatedAt: Date.now(),
        };
        acc.set(key, next);
        if (subjectType === "agent" && pool === displayPool) display[seat] = { before: players.find((x) => x.seat === seat)!.elo, after: next.elo };
      }
      for (const row of acc.values()) {
        await tx
          .insert(schema.ratings)
          .values(row)
          .onConflictDoUpdate({
            target: [schema.ratings.pool, schema.ratings.subjectType, schema.ratings.subjectKey, schema.ratings.gameId],
            set: { elo: row.elo, games: row.games, wins: row.wins, losses: row.losses, draws: row.draws, scoreSum: row.scoreSum, aggStats: row.aggStats, updatedAt: row.updatedAt },
          });
      }
    }
  }
  return display;
}

/** Baut alle Ratings aus den beendeten Matches neu auf (nach Cleanup oder Regeländerung). */
export async function recomputeAllRatings(): Promise<{ matches: number }> {
  const db = getDb();
  const finished = await db.select().from(schema.matches).where(eq(schema.matches.status, "finished")).orderBy(asc(schema.matches.finishedAt));
  await db.transaction(async (tx) => {
    await tx.delete(schema.ratings);
    for (const m of finished) {
      const result = m.result as (GameResult & { unrated?: string }) | null;
      if (!result || result.unrated) continue;
      const parts = await tx
        .select({ p: schema.matchParticipants, a: schema.agents })
        .from(schema.matchParticipants)
        .innerJoin(schema.agents, eq(schema.agents.id, schema.matchParticipants.agentId))
        .where(eq(schema.matchParticipants.matchId, m.id));
      const seats = parts
        .sort((x, y) => x.p.seat.localeCompare(y.p.seat))
        .map(({ p, a }) => [p.seat, { id: a.id, kind: a.kind, provider: a.provider, model: a.model }] as [Seat, Pick<AgentRow, "id" | "kind" | "model" | "provider">]);
      const display = await applyRatings(tx, { gameId: m.gameId, teamBased: getGame(m.gameId)?.engine.meta.teamBased ?? false, seats, result, ranked: m.ranked });
      for (const [seat, e] of Object.entries(display)) {
        await tx
          .update(schema.matchParticipants)
          .set({ eloBefore: e.before, eloAfter: e.after })
          .where(and(eq(schema.matchParticipants.matchId, m.id), eq(schema.matchParticipants.seat, seat)));
      }
    }
  });
  return { matches: finished.length };
}
