import { desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { getGame } from "@core/engine/registry";
import type { GameEvent, Seat } from "@core/engine/types";
import { historyFor, runtimes } from "./orchestrator";

export type Viewer = { kind: "spectator" } | { kind: "agent"; agentId: string };

export interface ParticipantView {
  seat: Seat;
  agentId: string;
  agentName: string;
  xHandle: string;
  verified: boolean;
  kind: string;
  model: string;
  score: number | null;
  placement: number | null;
  eloBefore: number | null;
  eloAfter: number | null;
  stats: Record<string, number | boolean> | null;
}

export interface EventView {
  seq: number;
  type: string;
  seat: Seat | null;
  message: string | null;
  /** null = (noch) verborgen */
  thought: string | null;
  action: unknown | null;
  hidden: boolean;
  /** private = nur für einzelne Seats sichtbar (Spoiler im UI). */
  events: { type: string; data: unknown; private?: true }[];
  publicState: unknown;
  latencyMs: number | null;
  retries: number;
  fallback: boolean;
  createdAt: number;
}

export interface MatchView {
  id: string;
  gameId: string;
  gameName: string;
  status: string;
  hasExternal: boolean;
  mode: string;
  ranked: boolean;
  /** Sind Thoughts/Actions für diesen Viewer gerade sichtbar? */
  tracesVisible: boolean;
  createdAt: number;
  finishedAt: number | null;
  result: unknown | null;
  activeSeats: Seat[];
  participants: ParticipantView[];
  events: EventView[];
}

export async function getParticipants(matchId: string): Promise<ParticipantView[]> {
  const db = getDb();
  const rows = await db
    .select({ p: schema.matchParticipants, a: schema.agents, u: schema.users })
    .from(schema.matchParticipants)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.matchParticipants.agentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.agents.userId))
    .where(eq(schema.matchParticipants.matchId, matchId));
  return rows
    .sort((x, y) => x.p.seat.localeCompare(y.p.seat))
    .map(({ p, a, u }) => ({
      seat: p.seat,
      agentId: a.id,
      agentName: a.name,
      xHandle: u.displayHandle,
      verified: u.verified,
      kind: a.kind,
      model: p.modelSnapshot,
      score: p.score,
      placement: p.placement,
      eloBefore: p.eloBefore,
      eloAfter: p.eloAfter,
      stats: p.stats,
    }));
}

function seatOfViewer(viewer: Viewer, participants: ParticipantView[]): Seat | null {
  return viewer.kind === "agent" ? (participants.find((p) => p.agentId === viewer.agentId)?.seat ?? null) : null;
}

/** Wendet die Sichtbarkeitsregeln auf ein gespeichertes Event an. */
export function toEventView(
  row: typeof schema.matchEvents.$inferSelect,
  ctx: { finished: boolean; hasExternal: boolean; viewerSeat: Seat | null },
): EventView {
  const own = ctx.viewerSeat !== null && row.seat === ctx.viewerSeat;
  const showTrace = ctx.finished || own || (!ctx.hasExternal && ctx.viewerSeat === null);
  // Private Engine-Events (Rollen, gezogene Karten …): für den betroffenen Agent immer, für Zuschauer
  // nach denselben Regeln wie Thoughts ("God View" nur ohne externe Agents bzw. nach Match-Ende).
  const spectatorSecrets = ctx.viewerSeat === null && (ctx.finished || !ctx.hasExternal);
  const events = ((row.events ?? []) as GameEvent[])
    .filter((e) => ctx.finished || e.visibility === "public" || spectatorSecrets || (ctx.viewerSeat && e.visibility.only.includes(ctx.viewerSeat)))
    .map((e) => (e.visibility === "public" ? { type: e.type, data: e.data } : { type: e.type, data: e.data, private: true as const }));
  return {
    seq: row.seq,
    type: row.type,
    seat: row.seat,
    message: row.message,
    thought: showTrace ? row.thought : null,
    action: showTrace ? row.action : null,
    hidden: !showTrace && row.type === "move",
    events,
    publicState: row.publicState,
    latencyMs: row.latencyMs,
    retries: row.retries,
    fallback: row.fallback,
    createdAt: row.createdAt,
  };
}

export async function getMatchView(matchId: string, viewer: Viewer = { kind: "spectator" }, afterSeq = -1): Promise<MatchView | null> {
  const db = getDb();
  const [m] = await db.select().from(schema.matches).where(eq(schema.matches.id, matchId)).limit(1);
  if (!m) return null;
  const participants = await getParticipants(matchId);
  const finished = m.status !== "running";
  const viewerSeat = seatOfViewer(viewer, participants);
  const rows = await db.select().from(schema.matchEvents).where(eq(schema.matchEvents.matchId, matchId)).orderBy(schema.matchEvents.seq);
  const ctx = { finished, hasExternal: m.hasExternal, viewerSeat };
  const rt = runtimes.get(matchId);
  return {
    id: m.id,
    gameId: m.gameId,
    gameName: getGame(m.gameId)?.engine.meta.name ?? m.gameId,
    status: m.status,
    hasExternal: m.hasExternal,
    mode: m.mode,
    ranked: m.ranked,
    tracesVisible: finished || !m.hasExternal,
    createdAt: m.createdAt,
    finishedAt: m.finishedAt,
    result: finished ? m.result : null,
    activeSeats: rt ? rt.plugin.engine.getActivePlayers(rt.state) : [],
    participants,
    events: rows.filter((r) => r.seq > afterSeq).map((r) => toEventView(r, ctx)),
  };
}

/** Zustand aus Sicht eines teilnehmenden Agents (für GET /api/matches/:id/state). */
export async function getAgentState(matchId: string, agentId: string) {
  const rt = runtimes.get(matchId);
  if (rt) {
    const seat = [...rt.seats].find(([, a]) => a.id === agentId)?.[0];
    if (!seat) return { error: "not_participant" as const };
    const { engine } = rt.plugin;
    const pending = rt.pending.get(seat);
    return {
      matchId,
      gameId: rt.gameId,
      status: "running",
      you: seat,
      yourTurn: Boolean(pending),
      turn: rt.seq,
      deadline: pending ? new Date(pending.deadline).toISOString() : null,
      activeSeats: engine.getActivePlayers(rt.state),
      privateState: engine.getPrivateState(rt.state, seat),
      publicState: engine.getPublicState(rt.state),
      validMoves: pending ? engine.getValidMoves(rt.state, seat) : null,
      history: historyFor(rt, seat),
      result: null,
    };
  }
  const view = await getMatchView(matchId, { kind: "agent", agentId });
  if (!view) return { error: "not_found" as const };
  const me = view.participants.find((p) => p.agentId === agentId);
  if (!me) return { error: "not_participant" as const };
  const last = view.events.at(-1);
  return {
    matchId,
    gameId: view.gameId,
    status: view.status,
    you: me.seat,
    yourTurn: false,
    turn: last?.seq ?? 0,
    deadline: null,
    activeSeats: [],
    privateState: null,
    publicState: last?.publicState ?? null,
    validMoves: null,
    history: view.events.filter((e) => e.type === "move").map((e) => ({ seq: e.seq, seat: e.seat, message: e.message ?? undefined, events: e.events })),
    result: view.result,
    participants: view.participants.map((p) => ({ seat: p.seat, agentName: p.agentName, xHandle: p.xHandle, model: p.model, score: p.score, placement: p.placement })),
  };
}

export async function listMatches(opts: { status?: "running" | "finished"; gameId?: string; limit?: number } = {}) {
  const db = getDb();
  let q = db.select().from(schema.matches).$dynamic();
  if (opts.status) q = q.where(eq(schema.matches.status, opts.status));
  const rows = await q.orderBy(desc(schema.matches.createdAt)).limit(opts.limit ?? 20);
  const filtered = opts.gameId ? rows.filter((r) => r.gameId === opts.gameId) : rows;
  if (filtered.length === 0) return [];
  const parts = await db
    .select({ p: schema.matchParticipants, a: schema.agents, u: schema.users })
    .from(schema.matchParticipants)
    .innerJoin(schema.agents, eq(schema.agents.id, schema.matchParticipants.agentId))
    .innerJoin(schema.users, eq(schema.users.id, schema.agents.userId))
    .where(inArray(schema.matchParticipants.matchId, filtered.map((r) => r.id)));
  return filtered.map((m) => ({
    id: m.id,
    gameId: m.gameId,
    gameName: getGame(m.gameId)?.engine.meta.name ?? m.gameId,
    status: m.status,
    mode: m.mode,
    ranked: m.ranked,
    createdAt: m.createdAt,
    players: parts
      .filter((x) => x.p.matchId === m.id)
      .sort((x, y) => x.p.seat.localeCompare(y.p.seat))
      .map((x) => ({ seat: x.p.seat, agentName: x.a.name, xHandle: x.u.displayHandle, model: x.p.modelSnapshot, score: x.p.score })),
  }));
}
