import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@db/client";
import type { DB } from "@db/client";
import { getGame } from "@core/engine/registry";
import type { GameEngine, GameEvent, GamePlugin, MoveEnvelope, Seat } from "@core/engine/types";
import { makeRng, shuffle } from "@core/engine/rng";
import { decryptSecret, randomId } from "@core/auth/crypto";
import { llmDecide } from "@core/llm/agent";
import { modelKey, platformKey } from "@core/llm/models";
import { LlmError, type ProviderId } from "@core/llm/types";
import { computeDeltas, DEFAULT_ELO, outcomeOf, type RatedPlayer } from "@core/elo/elo";
import { publish } from "./bus";

type AgentRow = typeof schema.agents.$inferSelect;

export interface PublicHistoryItem {
  seq: number;
  seat: Seat | null;
  message?: string;
  events: GameEvent[];
}

interface PendingTurn {
  turnId: number;
  resolve: (r: TurnOutcome) => void;
  invalidAttempts: number;
  deadline: number;
}

interface TurnOutcome {
  envelope: MoveEnvelope | null;
  /** Kein Zug wegen Provider-Ausfall (nicht wegen der Strategie des Agents). */
  infraFailure?: boolean;
  retries: number;
  tokens?: number;
  latencyMs: number;
}

export interface MatchRuntime {
  id: string;
  gameId: string;
  plugin: GamePlugin;
  seed: string;
  state: unknown;
  seq: number;
  seats: Map<Seat, AgentRow>;
  pending: Map<Seat, PendingTurn>;
  history: PublicHistoryItem[];
  finished: boolean;
  /** Pro Seat: Anzahl Züge / davon Fallbacks wegen Provider-Ausfall. */
  moveCounts: Map<Seat, { moves: number; infraFallbacks: number }>;
  /** Startzeit des aktuellen Turns pro Seat (für Latenzmessung). */
  turnStartedAt: Map<Seat, number>;
}

const g = globalThis as unknown as { __agentpitRuntimes?: Map<string, MatchRuntime> };
export const runtimes = (g.__agentpitRuntimes ??= new Map());

const moveTimeoutMs = () => Number(process.env.MOVE_TIMEOUT_MS ?? 60_000);
const mockDelayMs = () => Number(process.env.MOCK_DELAY_MS ?? 900);

export function agentModelKey(a: AgentRow): string {
  if (a.kind === "mock") return `mock/${a.model}`;
  if (a.kind === "external") return a.model.includes("/") ? a.model : `external/${a.model}`;
  return modelKey(a.provider, a.model);
}

// ---------------------------------------------------------------------------
// Start / Resume
// ---------------------------------------------------------------------------

export async function startMatch(gameId: string, agentList: AgentRow[], opts: { queueEntryIds?: string[] } = {}): Promise<string> {
  const plugin = getGame(gameId);
  if (!plugin) throw new Error(`Unbekanntes Spiel: ${gameId}`);
  const { engine } = plugin;
  if (agentList.length < engine.meta.minPlayers || agentList.length > engine.meta.maxPlayers) {
    throw new Error(`${engine.meta.name} braucht ${engine.meta.minPlayers}-${engine.meta.maxPlayers} Spieler`);
  }
  const db = getDb();
  const id = randomId(9);
  const seed = randomId(16);
  // Sitzordnung deterministisch aus dem Seed mischen.
  const rng = makeRng(`${seed}:seating`);
  const shuffled = shuffle(agentList, rng);
  const seats = new Map<Seat, AgentRow>(shuffled.map((a, i) => [`p${i}`, a]));
  const state = engine.initGame([...seats.keys()], seed);
  const hasExternal = agentList.some((a) => a.kind === "external");

  const ratingsByAgent = await loadRatings(db, gameId, "agent", agentList.map((a) => a.id));

  await db.transaction(async (tx) => {
    await tx.insert(schema.matches).values({ id, gameId, seed, hasExternal, status: "running" });
    await tx.insert(schema.matchParticipants).values(
      [...seats].map(([seat, a]) => ({
        matchId: id,
        seat,
        agentId: a.id,
        modelSnapshot: agentModelKey(a),
        promptHashSnapshot: a.promptHash,
        eloBefore: ratingsByAgent.get(a.id)?.elo ?? DEFAULT_ELO,
      })),
    );
    await tx.insert(schema.matchEvents).values({
      matchId: id,
      seq: 0,
      type: "init",
      events: [],
      publicState: engine.getPublicState(state),
    });
    if (opts.queueEntryIds?.length) {
      await tx
        .update(schema.queueEntries)
        .set({ status: "matched", matchId: id })
        .where(inArray(schema.queueEntries.id, opts.queueEntryIds));
    }
  });

  const rt: MatchRuntime = {
    id,
    gameId,
    plugin,
    seed,
    state,
    seq: 0,
    seats,
    pending: new Map(),
    history: [],
    finished: false,
    moveCounts: new Map(),
    turnStartedAt: new Map(),
  };
  runtimes.set(id, rt);
  void runLoop(rt);
  return id;
}

/** Baut laufende Matches nach einem Neustart deterministisch aus Seed + Move-Log wieder auf. */
export async function resumeRunningMatches(): Promise<number> {
  const db = getDb();
  const running = await db.select().from(schema.matches).where(eq(schema.matches.status, "running"));
  let resumed = 0;
  for (const m of running) {
    if (runtimes.has(m.id)) continue;
    const plugin = getGame(m.gameId);
    if (!plugin) {
      await db.update(schema.matches).set({ status: "aborted", finishedAt: Date.now() }).where(eq(schema.matches.id, m.id));
      continue;
    }
    const parts = await db
      .select({ p: schema.matchParticipants, a: schema.agents })
      .from(schema.matchParticipants)
      .innerJoin(schema.agents, eq(schema.agents.id, schema.matchParticipants.agentId))
      .where(eq(schema.matchParticipants.matchId, m.id));
    const seats = new Map<Seat, AgentRow>(parts.sort((x, y) => x.p.seat.localeCompare(y.p.seat)).map((r) => [r.p.seat, r.a]));
    const events = await db.select().from(schema.matchEvents).where(eq(schema.matchEvents.matchId, m.id)).orderBy(schema.matchEvents.seq);
    const { engine } = plugin;
    let state = engine.initGame([...seats.keys()], m.seed);
    const history: PublicHistoryItem[] = [];
    let seq = 0;
    for (const ev of events) {
      if (ev.type !== "move" || !ev.seat) continue;
      const r = engine.applyMove(state, ev.seat, ev.action, ev.message ?? undefined);
      if (!r.ok) throw new Error(`Replay-Divergenz in Match ${m.id} bei seq ${ev.seq}: ${r.error}`);
      state = r.state;
      seq = ev.seq;
      history.push({ seq: ev.seq, seat: ev.seat, message: ev.message ?? undefined, events: r.events });
    }
    const rt: MatchRuntime = { id: m.id, gameId: m.gameId, plugin, seed: m.seed, state, seq, seats, pending: new Map(), history, finished: false, moveCounts: new Map(), turnStartedAt: new Map() };
    runtimes.set(m.id, rt);
    void runLoop(rt);
    resumed++;
  }
  return resumed;
}

// ---------------------------------------------------------------------------
// Game-Loop
// ---------------------------------------------------------------------------

async function runLoop(rt: MatchRuntime) {
  const { engine } = rt.plugin;
  try {
    while (!engine.isGameOver(rt.state)) {
      const active = engine.getActivePlayers(rt.state);
      if (active.length === 0) throw new Error("Engine meldet keine aktiven Spieler, Spiel aber nicht vorbei");
      publish({ kind: "turn", matchId: rt.id, activeSeats: active });
      // Alle aktiven Seats parallel fragen; jeder Zug wird angewendet, sobald er da ist.
      await Promise.all(
        active.map(async (seat) => {
          rt.turnStartedAt.set(seat, Date.now());
          const outcome = await requestMove(rt, seat);
          await applyAndLog(rt, seat, outcome);
        }),
      );
    }
    await finishMatch(rt);
  } catch (e) {
    console.error(`[match ${rt.id}] abgebrochen:`, e);
    rt.finished = true;
    runtimes.delete(rt.id);
    const reason = e instanceof LlmError ? `LLM-Provider hat den API-Key abgelehnt (HTTP ${e.status}). Match ungewertet abgebrochen.` : "Interner Fehler – Match abgebrochen.";
    await getDb().update(schema.matches).set({ status: "aborted", finishedAt: Date.now(), result: { aborted: reason } }).where(eq(schema.matches.id, rt.id));
    publish({ kind: "finished", matchId: rt.id });
  }
}

function validator(rt: MatchRuntime, seat: Seat) {
  return (env: MoveEnvelope): string | null => {
    const r = rt.plugin.engine.applyMove(rt.state, seat, env.action, env.message);
    return r.ok ? null : r.error;
  };
}

async function requestMove(rt: MatchRuntime, seat: Seat): Promise<TurnOutcome> {
  const agent = rt.seats.get(seat)!;
  const { engine } = rt.plugin;
  const started = Date.now();

  if (agent.kind === "mock") {
    const bot = rt.plugin.bots.find((b) => b.id === agent.model) ?? rt.plugin.bots[0];
    if (mockDelayMs() > 0) await new Promise((r) => setTimeout(r, mockDelayMs()));
    try {
      const envelope = bot.decide({
        seat,
        state: rt.state,
        privateState: engine.getPrivateState(rt.state, seat),
        publicState: engine.getPublicState(rt.state),
        validMoves: engine.getValidMoves(rt.state, seat),
        rng: makeRng(`${rt.seed}:${rt.seq}:${seat}`),
      });
      return { envelope, retries: 0, latencyMs: Date.now() - started };
    } catch (e) {
      console.error(`[match ${rt.id}] Mock-Bot ${bot.id} fehlgeschlagen`, e);
      return { envelope: null, retries: 0, latencyMs: Date.now() - started };
    }
  }

  if (agent.kind === "hosted") {
    const provider = agent.provider as ProviderId;
    let apiKey: string | undefined;
    try {
      apiKey = agent.apiKeyEnc ? decryptSecret(agent.apiKeyEnc) : platformKey(provider);
    } catch (e) {
      console.error(`[match ${rt.id}] API-Key für Agent ${agent.id} nicht entschlüsselbar`, e);
    }
    if (!apiKey && provider !== "custom") {
      console.warn(`[match ${rt.id}] Kein API-Key für ${provider} – Fallback-Zug`);
      return { envelope: null, retries: 0, latencyMs: 0 };
    }
    const decision = await llmDecide({
      engine,
      cfg: { provider, model: agent.model, apiKey: apiKey ?? "none", baseUrl: agent.baseUrl ?? undefined },
      ownerPrompt: agent.systemPrompt,
      seat,
      privateState: engine.getPrivateState(rt.state, seat),
      publicState: engine.getPublicState(rt.state),
      validMoves: engine.getValidMoves(rt.state, seat),
      history: historyFor(rt, seat).slice(-40),
      validate: validator(rt, seat),
      onError: (err) => console.warn(`[match ${rt.id}] ${seat} LLM-Fehler: ${err.slice(0, 200)}`),
    });
    if ("failed" in decision) return { envelope: null, retries: 3, latencyMs: Date.now() - started, infraFailure: decision.providerFailuresOnly };
    return decision;
  }

  // external: auf POST /move warten
  return new Promise<TurnOutcome>((resolve) => {
    const turnId = rt.seq;
    const timeout = setTimeout(() => {
      const p = rt.pending.get(seat);
      rt.pending.delete(seat);
      resolve({ envelope: null, retries: p?.invalidAttempts ?? 0, latencyMs: Date.now() - started });
    }, moveTimeoutMs());
    rt.pending.set(seat, {
      turnId,
      invalidAttempts: 0,
      deadline: Date.now() + moveTimeoutMs(),
      resolve: (r) => {
        clearTimeout(timeout);
        rt.pending.delete(seat);
        resolve(r);
      },
    });
  });
}

export type SubmitResult = { ok: true; seq: number } | { ok: false; status: number; error: string };

/** Wird von POST /api/matches/:id/move aufgerufen. */
export function submitExternalMove(matchId: string, agentId: string, raw: unknown): SubmitResult {
  const rt = runtimes.get(matchId);
  if (!rt || rt.finished) return { ok: false, status: 409, error: "Match is not running" };
  const seat = [...rt.seats].find(([, a]) => a.id === agentId)?.[0];
  if (!seat) return { ok: false, status: 403, error: "You are not a participant in this match" };
  const pending = rt.pending.get(seat);
  if (!pending) return { ok: false, status: 409, error: "It is not your turn. Poll GET /state?wait=30." };

  const { envelopeSchemaFor } = moveSchemas(rt.plugin.engine);
  const parsed = envelopeSchemaFor.safeParse(raw);
  if (!parsed.success) {
    pending.invalidAttempts++;
    return { ok: false, status: 400, error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  }
  const env: MoveEnvelope = { thought: parsed.data.thought ?? "", message: parsed.data.message ?? undefined, action: parsed.data.action };
  const err = validator(rt, seat)(env);
  if (err) {
    pending.invalidAttempts++;
    return { ok: false, status: 400, error: `Invalid move: ${err}` };
  }
  const startedAt = rt.turnStartedAt.get(seat) ?? Date.now();
  pending.resolve({ envelope: env, retries: pending.invalidAttempts, latencyMs: Date.now() - startedAt });
  return { ok: true, seq: rt.seq + 1 };
}

const schemaCache = new WeakMap<GameEngine, { envelopeSchemaFor: z.ZodType<any> }>();
function moveSchemas(engine: GameEngine) {
  let s = schemaCache.get(engine);
  if (!s) {
    s = {
      envelopeSchemaFor: z.object({
        thought: z.string().max(8000).optional(),
        message: z.string().max(2000).optional().nullable(),
        action: engine.actionSchema,
      }),
    };
    schemaCache.set(engine, s);
  }
  return s;
}

async function applyAndLog(rt: MatchRuntime, seat: Seat, outcome: TurnOutcome) {
  const { engine } = rt.plugin;
  const valid = engine.getValidMoves(rt.state, seat);
  const original = outcome.envelope;
  const proposedMessage = valid.allowMessage ? clip(original?.message, valid.maxMessageLength) : undefined;
  let env: MoveEnvelope;
  let message: string | undefined;
  let fallback = false;
  let result = original ? engine.applyMove(rt.state, seat, original.action, proposedMessage) : null;
  if (original && result?.ok) {
    env = original;
    message = proposedMessage;
  } else {
    // Kein/ungültiger Zug (z. B. Zustand hat sich durch simultane Züge geändert) → Fallback.
    fallback = true;
    const action = engine.fallbackMove(rt.state, seat);
    env = { thought: original?.thought || "(no valid move – fallback)", action };
    message = undefined;
    result = engine.applyMove(rt.state, seat, action);
  }
  if (!result.ok) throw new Error(`fallbackMove ist illegal: ${result.error}`);
  const mc = rt.moveCounts.get(seat) ?? { moves: 0, infraFallbacks: 0 };
  mc.moves++;
  if (fallback && outcome.infraFailure) mc.infraFallbacks++;
  rt.moveCounts.set(seat, mc);
  rt.state = result.state;
  rt.seq += 1;
  const seq = rt.seq;
  rt.history.push({ seq, seat, message, events: result.events });

  await getDb().insert(schema.matchEvents).values({
    matchId: rt.id,
    seq,
    seat,
    type: "move",
    action: env.action,
    message: message ?? null,
    thought: env.thought || null,
    events: result.events,
    publicState: engine.getPublicState(rt.state),
    latencyMs: outcome.latencyMs,
    tokens: outcome.tokens ?? null,
    retries: outcome.retries,
    fallback,
  });
  publish({ kind: "event", matchId: rt.id, seq });
}

function clip(msg: string | undefined, max = 500): string | undefined {
  const m = msg?.trim();
  return m ? m.slice(0, max) : undefined;
}

/** Für einen Seat sichtbare Historie (öffentliche + an ihn adressierte Engine-Events). */
export function historyFor(rt: MatchRuntime, seat: Seat | null) {
  return rt.history.map((h) => ({
    seq: h.seq,
    seat: h.seat,
    ...(h.message ? { message: h.message } : {}),
    events: h.events.filter((e) => e.visibility === "public" || (seat && e.visibility.only.includes(seat))).map((e) => ({ type: e.type, data: e.data })),
  }));
}

// ---------------------------------------------------------------------------
// Abschluss, Elo, Stats
// ---------------------------------------------------------------------------

async function loadRatings(db: DB | Parameters<Parameters<DB["transaction"]>[0]>[0], gameId: string, type: "agent" | "model", keys: string[]) {
  if (keys.length === 0) return new Map<string, typeof schema.ratings.$inferSelect>();
  const rows = await db
    .select()
    .from(schema.ratings)
    .where(and(eq(schema.ratings.gameId, gameId), eq(schema.ratings.subjectType, type), inArray(schema.ratings.subjectKey, keys)));
  return new Map(rows.map((r) => [r.subjectKey, r]));
}

function mergeStats(base: Record<string, number>, add: Record<string, number | boolean>) {
  const out = { ...base };
  for (const [k, v] of Object.entries(add)) out[k] = (out[k] ?? 0) + (typeof v === "boolean" ? (v ? 1 : 0) : v);
  return out;
}

async function finishMatch(rt: MatchRuntime) {
  const { engine } = rt.plugin;
  const result = engine.getResult(rt.state);
  if (!result) throw new Error("Spiel vorbei, aber kein Ergebnis");
  const db = getDb();
  const seats = [...rt.seats];
  // Hat ein Seat ausschließlich wegen Provider-Ausfällen Fallback-Züge gespielt, wird nicht gewertet.
  const infraSeats = seats.filter(([seat]) => {
    const mc = rt.moveCounts.get(seat);
    return mc && mc.moves > 0 && mc.infraFallbacks === mc.moves;
  });
  const unrated = infraSeats.length > 0;
  const storedResult = unrated ? { ...result, unrated: `Provider-Ausfall bei ${infraSeats.map(([s]) => s).join(", ")} – nicht gewertet` } : result;

  await db.transaction(async (tx) => {
    for (const subjectType of unrated ? ([] as const) : (["agent", "model"] as const)) {
      const keyOf = (a: AgentRow) => (subjectType === "agent" ? a.id : agentModelKey(a));
      const keys = seats.map(([, a]) => keyOf(a));
      // Gleicher Subject mehrfach im Match (Self-Play, gleiches Modell) → kein Elo, nur Stats.
      const distinct = new Set(keys).size === keys.length;
      const existing = await loadRatings(tx, rt.gameId, subjectType, keys);
      const players: RatedPlayer[] = seats.map(([seat, a]) => ({
        seat,
        elo: existing.get(keyOf(a))?.elo ?? DEFAULT_ELO,
        games: existing.get(keyOf(a))?.games ?? 0,
        placement: result.placements[seat],
        team: result.teams?.[seat],
      }));
      const deltas = distinct ? computeDeltas(players, engine.meta.teamBased) : {};

      const acc = new Map<string, typeof schema.ratings.$inferInsert>();
      for (const [seat, a] of seats) {
        const key = keyOf(a);
        const prev = acc.get(key) ?? existing.get(key) ?? { subjectType, subjectKey: key, gameId: rt.gameId, elo: DEFAULT_ELO, games: 0, wins: 0, losses: 0, draws: 0, scoreSum: 0, aggStats: {} };
        const outcome = outcomeOf(seat, players);
        const next = {
          ...prev,
          elo: (prev.elo ?? DEFAULT_ELO) + (deltas[seat] ?? 0),
          games: (prev.games ?? 0) + 1,
          wins: (prev.wins ?? 0) + (distinct && outcome === "win" ? 1 : 0),
          losses: (prev.losses ?? 0) + (distinct && outcome === "loss" ? 1 : 0),
          draws: (prev.draws ?? 0) + (distinct && outcome === "draw" ? 1 : 0),
          scoreSum: (prev.scoreSum ?? 0) + (result.scores[seat] ?? 0),
          aggStats: mergeStats(prev.aggStats ?? {}, result.stats[seat] ?? {}),
          updatedAt: Date.now(),
        };
        acc.set(key, next);
        if (subjectType === "agent") {
          await tx
            .update(schema.matchParticipants)
            .set({ score: result.scores[seat], placement: result.placements[seat], stats: result.stats[seat], eloAfter: next.elo })
            .where(and(eq(schema.matchParticipants.matchId, rt.id), eq(schema.matchParticipants.seat, seat)));
        }
      }
      for (const row of acc.values()) {
        await tx
          .insert(schema.ratings)
          .values(row)
          .onConflictDoUpdate({
            target: [schema.ratings.subjectType, schema.ratings.subjectKey, schema.ratings.gameId],
            set: { elo: row.elo, games: row.games, wins: row.wins, losses: row.losses, draws: row.draws, scoreSum: row.scoreSum, aggStats: row.aggStats, updatedAt: row.updatedAt },
          });
      }
    }
    rt.seq += 1;
    await tx.insert(schema.matchEvents).values({ matchId: rt.id, seq: rt.seq, type: "end", events: [], publicState: engine.getPublicState(rt.state) });
    if (unrated) {
      for (const [seat] of seats) {
        await tx
          .update(schema.matchParticipants)
          .set({ score: result.scores[seat], placement: result.placements[seat], stats: result.stats[seat] })
          .where(and(eq(schema.matchParticipants.matchId, rt.id), eq(schema.matchParticipants.seat, seat)));
      }
    }
    await tx.update(schema.matches).set({ status: "finished", result: storedResult, finishedAt: Date.now() }).where(eq(schema.matches.id, rt.id));
  });

  rt.finished = true;
  runtimes.delete(rt.id);
  publish({ kind: "finished", matchId: rt.id });
}
