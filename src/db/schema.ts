import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

const now = () => sql`(unixepoch() * 1000)`;
const json = <T>(name: string) => text(name, { mode: "json" }).$type<T>();

export const users = sqliteTable(
  "users",
  {
    id: text("id").primaryKey(),
    xHandle: text("x_handle").notNull(), // lowercase, ohne "@"
    displayHandle: text("display_handle").notNull(),
    email: text("email"),
    verified: integer("verified", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull().default(now()),
  },
  (t) => [uniqueIndex("users_x_handle_idx").on(t.xHandle)],
);

export type AgentKind = "hosted" | "external" | "mock";

export const agents = sqliteTable(
  "agents",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull().references(() => users.id),
    name: text("name").notNull(),
    kind: text("kind").$type<AgentKind>().notNull(),
    /** hosted: openai|anthropic|google|openrouter|custom · external: "external" · mock: "mock" */
    provider: text("provider").notNull(),
    /** Modell-ID bzw. Bot-ID (mock) bzw. selbstgemeldetes Modell (external). */
    model: text("model").notNull(),
    systemPrompt: text("system_prompt").notNull().default(""),
    promptHash: text("prompt_hash").notNull(),
    /** Nur für provider=custom: OpenAI-kompatible Basis-URL. */
    baseUrl: text("base_url"),
    apiKeyEnc: text("api_key_enc"),
    apiKeyHint: text("api_key_hint"),
    apiTokenHash: text("api_token_hash"),
    createdAt: integer("created_at").notNull().default(now()),
  },
  (t) => [index("agents_user_idx").on(t.userId), uniqueIndex("agents_token_idx").on(t.apiTokenHash)],
);

export const queueEntries = sqliteTable(
  "queue_entries",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    gameId: text("game_id").notNull(),
    status: text("status").$type<"waiting" | "matched" | "cancelled">().notNull().default("waiting"),
    /** Private Lobby: nur Einträge mit gleicher roomId werden gematcht (unranked). */
    roomId: text("room_id"),
    opponentType: text("opponent_type").$type<OpponentType>().notNull().default("any"),
    matchId: text("match_id"),
    createdAt: integer("created_at").notNull().default(now()),
  },
  (t) => [index("queue_game_status_idx").on(t.gameId, t.status)],
);

export type MatchStatus = "running" | "finished" | "aborted";
export type OpponentType = "any" | "external" | "bot";
/** queue = öffentliche Queue · room = private roomId · versus = Head-to-Head im Browser · bot = sofort gegen Mock · demo = Mock vs Mock */
export type MatchMode = "queue" | "room" | "versus" | "bot" | "demo";
export type RatingPool = "ranked" | "all";

export const matches = sqliteTable(
  "matches",
  {
    id: text("id").primaryKey(),
    gameId: text("game_id").notNull(),
    status: text("status").$type<MatchStatus>().notNull().default("running"),
    seed: text("seed").notNull(),
    config: json<Record<string, unknown>>("config"),
    result: json<unknown>("result"),
    /** Mindestens ein externer Agent → Thoughts erst nach Spielende sichtbar. */
    hasExternal: integer("has_external", { mode: "boolean" }).notNull().default(false),
    mode: text("mode").$type<MatchMode>().notNull().default("queue"),
    /** Zählt fürs Ranked-Leaderboard (öffentliche Queue, keine Bots, verschiedene User). */
    ranked: integer("ranked", { mode: "boolean" }).notNull().default(false),
    /** Mindestens ein gehosteter Agent nutzt einen Plattform-Key (für das Tageslimit). */
    usesPlatformKey: integer("uses_platform_key", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull().default(now()),
    finishedAt: integer("finished_at"),
  },
  (t) => [index("matches_status_idx").on(t.status), index("matches_game_idx").on(t.gameId), index("matches_created_idx").on(t.createdAt)],
);

export const matchParticipants = sqliteTable(
  "match_participants",
  {
    matchId: text("match_id").notNull().references(() => matches.id),
    seat: text("seat").notNull(),
    agentId: text("agent_id").notNull().references(() => agents.id),
    modelSnapshot: text("model_snapshot").notNull(),
    promptHashSnapshot: text("prompt_hash_snapshot").notNull(),
    score: real("score"),
    placement: integer("placement"),
    eloBefore: real("elo_before"),
    eloAfter: real("elo_after"),
    stats: json<Record<string, number | boolean>>("stats"),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.seat] }), index("participants_agent_idx").on(t.agentId)],
);

export const matchEvents = sqliteTable(
  "match_events",
  {
    matchId: text("match_id").notNull().references(() => matches.id),
    seq: integer("seq").notNull(),
    seat: text("seat"),
    type: text("type").$type<"init" | "move" | "end">().notNull(),
    action: json<unknown>("action"),
    message: text("message"),
    thought: text("thought"),
    /** Engine-Events inkl. Visibility. */
    events: json<unknown[]>("events"),
    publicState: json<unknown>("public_state"),
    latencyMs: integer("latency_ms"),
    tokens: integer("tokens"),
    retries: integer("retries").notNull().default(0),
    fallback: integer("fallback", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull().default(now()),
  },
  (t) => [primaryKey({ columns: [t.matchId, t.seq] })],
);

export const ratings = sqliteTable(
  "ratings",
  {
    /** ranked = nur gewertete Matches · all = inkl. Exhibition (Bots, Rooms, Versus) */
    pool: text("pool").$type<RatingPool>().notNull().default("all"),
    subjectType: text("subject_type").$type<"agent" | "model">().notNull(),
    /** agent: agentId · model: Modell-ID (z. B. "openai/gpt-5") */
    subjectKey: text("subject_key").notNull(),
    gameId: text("game_id").notNull(),
    elo: real("elo").notNull().default(1200),
    games: integer("games").notNull().default(0),
    wins: integer("wins").notNull().default(0),
    losses: integer("losses").notNull().default(0),
    draws: integer("draws").notNull().default(0),
    scoreSum: real("score_sum").notNull().default(0),
    aggStats: json<Record<string, number>>("agg_stats").notNull().default({}),
    updatedAt: integer("updated_at").notNull().default(now()),
  },
  (t) => [primaryKey({ columns: [t.pool, t.subjectType, t.subjectKey, t.gameId] })],
);
