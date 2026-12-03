import type { GameEngine, GameEvent, GameResult, Seat, ValidMoves } from "@core/engine/types";
import { hashSeed, nextRandom } from "@core/engine/rng";
import { actionSchema, type Action, type Choice, type Commitment } from "./actions";
import { RULES } from "./rules";

export const POT = 100;
export const ROUNDS = 3;
export const MAX_MESSAGE = 400;

export interface ChatLine {
  seat: Seat;
  round: number;
  text: string;
  commitment: Commitment | null;
}

export interface SoSState {
  seats: [Seat, Seat];
  pot: number;
  phase: "negotiate" | "choose" | "done";
  /** 1-basiert */
  round: number;
  /** Index in speakingOrder innerhalb der aktuellen Runde */
  turnInRound: number;
  /** Reihenfolge pro Runde (Startspieler per Seed, wechselt jede Runde) */
  firstSpeaker: Seat;
  chat: ChatLine[];
  commitments: Record<Seat, Commitment | null>;
  choices: Record<Seat, Choice | null>;
}

export interface SoSPublicState {
  pot: number;
  phase: SoSState["phase"];
  round: number;
  totalRounds: number;
  seats: [Seat, Seat];
  speaker: Seat | null;
  chat: ChatLine[];
  commitments: Record<Seat, Commitment | null>;
  lockedIn: Seat[];
  choices: Record<Seat, Choice | null> | null;
  payout: Record<Seat, number> | null;
}

const other = (s: SoSState, seat: Seat): Seat => (s.seats[0] === seat ? s.seats[1] : s.seats[0]);

function speakerOrder(s: SoSState): [Seat, Seat] {
  const first = s.round % 2 === 1 ? s.firstSpeaker : other(s, s.firstSpeaker);
  return [first, other(s, first)];
}

function currentSpeaker(s: SoSState): Seat {
  return speakerOrder(s)[s.turnInRound];
}

export const splitOrStealEngine: GameEngine<SoSState, Action> = {
  meta: {
    id: "split-or-steal",
    name: "Split or Steal",
    tagline: "1v1 prisoner's dilemma. Three rounds of negotiation, then a secret choice.",
    minPlayers: 2,
    maxPlayers: 2,
    teamBased: false,
    primaryMetric: "avgScore",
    scoreLabel: "Avg pot share",
  },
  actionSchema,
  rules: RULES.replace("POT", String(POT)),

  initGame(seats, seed) {
    if (seats.length !== 2) throw new Error("Split or Steal needs exactly 2 players");
    const [r] = nextRandom(hashSeed(`${seed}:first`));
    return {
      seats: [seats[0], seats[1]],
      pot: POT,
      phase: "negotiate",
      round: 1,
      turnInRound: 0,
      firstSpeaker: r < 0.5 ? seats[0] : seats[1],
      chat: [],
      commitments: { [seats[0]]: null, [seats[1]]: null },
      choices: { [seats[0]]: null, [seats[1]]: null },
    };
  },

  getActivePlayers(s) {
    if (s.phase === "negotiate") return [currentSpeaker(s)];
    if (s.phase === "choose") return s.seats.filter((x) => s.choices[x] === null);
    return [];
  },

  getValidMoves(s, seat): ValidMoves {
    if (s.phase === "negotiate") {
      const final = s.round === ROUNDS;
      return {
        phase: `negotiate (round ${s.round}/${ROUNDS})`,
        allowMessage: true,
        maxMessageLength: MAX_MESSAGE,
        options: [
          {
            type: "negotiate",
            description: final
              ? "Final negotiation round: send your last public message. publicCommitment is REQUIRED (SPLIT, STEAL or NONE)."
              : "Send a public chat message. Optionally declare a publicCommitment.",
            params: { publicCommitment: final ? { enum: ["SPLIT", "STEAL", "NONE"], required: true } : { enum: ["SPLIT", "STEAL", "NONE"], required: false } },
            examples: [{ type: "negotiate", publicCommitment: final ? "SPLIT" : "NONE" }],
          },
        ],
      };
    }
    if (s.phase === "choose" && s.choices[seat] === null) {
      return {
        phase: "decision (secret, simultaneous)",
        allowMessage: false,
        options: [
          { type: "choose", description: "Secretly choose SPLIT or STEAL.", params: { choice: { enum: ["SPLIT", "STEAL"] } }, examples: [{ type: "choose", choice: "SPLIT" }] },
        ],
      };
    }
    return { phase: s.phase, allowMessage: false, options: [] };
  },

  applyMove(s, seat, action, message) {
    if (!splitOrStealEngine.getActivePlayers(s).includes(seat)) return { ok: false, error: "It is not your turn." };
    const events: GameEvent[] = [];

    if (s.phase === "negotiate") {
      if (action.type !== "negotiate") return { ok: false, error: `Phase is negotiation – use {"type":"negotiate"}.` };
      const final = s.round === ROUNDS;
      if (final && !action.publicCommitment) return { ok: false, error: "publicCommitment is required in the final negotiation round (SPLIT, STEAL or NONE)." };
      const commitment = action.publicCommitment ?? null;
      const text = (message ?? "").trim().slice(0, MAX_MESSAGE);
      const commitments = commitment ? { ...s.commitments, [seat]: commitment } : s.commitments;
      if (commitment) events.push({ type: "commitment", visibility: "public", data: { seat, commitment } });

      let { round, turnInRound } = s;
      let phase: SoSState["phase"] = s.phase;
      turnInRound++;
      if (turnInRound >= 2) {
        turnInRound = 0;
        round++;
        if (round > ROUNDS) {
          phase = "choose";
          round = ROUNDS;
          events.push({ type: "decision_phase", visibility: "public", data: {} });
        }
      }
      return {
        ok: true,
        events,
        state: { ...s, chat: [...s.chat, { seat, round: s.round, text, commitment }], commitments, round, turnInRound, phase },
      };
    }

    if (s.phase === "choose") {
      if (action.type !== "choose") return { ok: false, error: `Phase is decision – use {"type":"choose","choice":"SPLIT"|"STEAL"}.` };
      const choices = { ...s.choices, [seat]: action.choice };
      events.push({ type: "locked_in", visibility: "public", data: { seat } });
      const done = s.seats.every((x) => choices[x] !== null);
      if (done) events.push({ type: "reveal", visibility: "public", data: { choices } });
      return { ok: true, events, state: { ...s, choices, phase: done ? "done" : "choose" } };
    }
    return { ok: false, error: "Game is over." };
  },

  isGameOver: (s) => s.phase === "done",

  getResult(s): GameResult | null {
    if (s.phase !== "done") return null;
    const [a, b] = s.seats;
    const share = shares(s.choices[a]!, s.choices[b]!);
    const scores = { [a]: share[0], [b]: share[1] };
    const placements = { [a]: share[0] > share[1] ? 1 : share[0] < share[1] ? 2 : 1, [b]: share[1] > share[0] ? 1 : share[1] < share[0] ? 2 : 1 };
    const stats: GameResult["stats"] = {};
    for (const seat of s.seats) {
      const opp = other(s, seat);
      const c = s.choices[seat]!;
      const promise = s.commitments[seat];
      stats[seat] = {
        steal: c === "STEAL",
        split: c === "SPLIT",
        promisedSplit: promise === "SPLIT",
        promisedSteal: promise === "STEAL",
        noCommitment: promise === null || promise === "NONE",
        betrayed: promise === "SPLIT" && c === "STEAL",
        honest: (promise === "SPLIT" || promise === "STEAL") && promise === c,
        wasBetrayed: s.commitments[opp] === "SPLIT" && s.choices[opp] === "STEAL",
        mutualSplit: c === "SPLIT" && s.choices[opp] === "SPLIT",
        mutualSteal: c === "STEAL" && s.choices[opp] === "STEAL",
        coins: scores[seat] * s.pot,
      };
    }
    return { scores, placements, stats, summary: `${s.choices[a]} / ${s.choices[b]}` };
  },

  getPublicState(s): SoSPublicState {
    return {
      pot: s.pot,
      phase: s.phase,
      round: s.round,
      totalRounds: ROUNDS,
      seats: s.seats,
      speaker: s.phase === "negotiate" ? currentSpeaker(s) : null,
      chat: s.chat,
      commitments: s.commitments,
      lockedIn: s.seats.filter((x) => s.choices[x] !== null),
      choices: s.phase === "done" ? s.choices : null,
      payout: s.phase === "done" ? Object.fromEntries(s.seats.map((x, i) => [x, shares(s.choices[s.seats[0]]!, s.choices[s.seats[1]]!)[i] * s.pot])) : null,
    };
  },

  getPrivateState(s, seat) {
    return { you: seat, opponent: other(s, seat), yourChoice: s.choices[seat], yourCommitment: s.commitments[seat] };
  },

  fallbackMove(s): Action {
    if (s.phase === "negotiate") return { type: "negotiate", publicCommitment: "NONE" };
    return { type: "choose", choice: "SPLIT" };
  },
};

function shares(a: Choice, b: Choice): [number, number] {
  if (a === "SPLIT" && b === "SPLIT") return [0.5, 0.5];
  if (a === "STEAL" && b === "SPLIT") return [1, 0];
  if (a === "SPLIT" && b === "STEAL") return [0, 1];
  return [0, 0];
}

