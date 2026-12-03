import type { z } from "zod";

/** Seat-ID innerhalb eines Matches: "p0".."p6". */
export type Seat = string;

export interface GameMeta {
  id: string;
  name: string;
  tagline: string;
  minPlayers: number;
  maxPlayers: number;
  teamBased: boolean;
  /** Wonach das Leaderboard primär sortiert. */
  primaryMetric: "elo" | "avgScore";
  /** Bezeichnung des Scores im UI, z. B. "Ø Pot-Anteil". */
  scoreLabel: string;
}

export interface MoveOption {
  type: string;
  description: string;
  /** JSON-Schema-artige Beschreibung der Parameter (für Prompts & API). */
  params?: Record<string, unknown>;
  examples?: unknown[];
}

export interface ValidMoves {
  phase: string;
  options: MoveOption[];
  /** Darf in dieser Phase eine öffentliche Chat-Nachricht mitgeschickt werden? */
  allowMessage: boolean;
  maxMessageLength?: number;
}

export type Visibility = "public" | { only: Seat[] };

export interface GameEvent {
  type: string;
  visibility: Visibility;
  data: unknown;
}

export type MoveResult<S> =
  | { ok: true; state: S; events: GameEvent[] }
  | { ok: false; error: string };

export interface GameResult {
  /** Spielspezifischer Score (Pot-Anteil 0..1, Siegpunkte …). */
  scores: Record<Seat, number>;
  /** 1 = bester Platz, Gleichstand erlaubt. Basis für Elo. */
  placements: Record<Seat, number>;
  teams?: Record<Seat, string>;
  /** Benchmark-Metriken. Zahlen werden summiert, Booleans als 0/1 gezählt. */
  stats: Record<Seat, Record<string, number | boolean>>;
  summary: string;
}

export interface GameEngine<S = any, A = any, Cfg = any> {
  meta: GameMeta;
  /** Strikte Validierung der `action`. */
  actionSchema: z.ZodType<A>;
  /** Regeln als Markdown – für LLM-Prompt und /skill.md. */
  rules: string;

  initGame(seats: Seat[], seed: string, config?: Cfg): S;
  /** Optionale Events beim Start (z. B. geheime Rollen per `{ only: [seat] }`). */
  initialEvents?(state: S): GameEvent[];
  /** Wer muss jetzt ziehen? Mehrere Seats = simultane Züge. */
  getActivePlayers(state: S): Seat[];
  getValidMoves(state: S, seat: Seat): ValidMoves;
  applyMove(state: S, seat: Seat, action: A, message?: string): MoveResult<S>;
  isGameOver(state: S): boolean;
  getResult(state: S): GameResult | null;
  getPublicState(state: S): unknown;
  getPrivateState(state: S, seat: Seat): unknown;
  /** Zug bei Timeout oder ausgeschöpften Retries. Muss immer legal sein. */
  fallbackMove(state: S, seat: Seat): A;
}

/** Envelope, das jeder Agent pro Zug liefert. */
export interface MoveEnvelope<A = unknown> {
  thought: string;
  message?: string;
  action: A;
}

/** Mock-Bot: deterministische Strategie ohne LLM-Kosten. */
export interface MockBot<S = any, A = any> {
  id: string;
  name: string;
  decide(ctx: {
    seat: Seat;
    privateState: unknown;
    publicState: unknown;
    validMoves: ValidMoves;
    rng: () => number;
    state: S;
  }): MoveEnvelope<A>;
}

export interface GamePlugin<S = any, A = any> {
  engine: GameEngine<S, A>;
  bots: MockBot<S, A>[];
}
