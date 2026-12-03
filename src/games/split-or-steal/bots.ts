import type { MockBot, MoveEnvelope } from "@core/engine/types";
import type { Action, Choice, Commitment } from "./actions";
import type { SoSPublicState, SoSState } from "./engine";

type Ctx = Parameters<MockBot<SoSState, Action>["decide"]>[0];

const pick = <T,>(arr: T[], rng: () => number) => arr[Math.floor(rng() * arr.length)];

function opponentCommitment(ctx: Ctx): Commitment | null {
  const pub = ctx.publicState as SoSPublicState;
  const opp = pub.seats.find((x) => x !== ctx.seat)!;
  return pub.commitments[opp];
}

/** Baut einen Bot aus: Chat-Zeilen pro Runde, Commitment-Strategie, Entscheidungs-Strategie. */
function bot(
  id: string,
  name: string,
  spec: {
    lines: string[][];
    commit: (ctx: Ctx, round: number) => Commitment | undefined;
    choose: (ctx: Ctx) => Choice;
    thought: (ctx: Ctx, phase: "negotiate" | "choose", decision?: string) => string;
  },
): MockBot<SoSState, Action> {
  return {
    id,
    name,
    decide(ctx): MoveEnvelope<Action> {
      const pub = ctx.publicState as SoSPublicState;
      if (pub.phase === "negotiate") {
        const round = pub.round;
        const commitment = spec.commit(ctx, round) ?? (round === pub.totalRounds ? "NONE" : undefined);
        return {
          thought: spec.thought(ctx, "negotiate"),
          message: pick(spec.lines[Math.min(round - 1, spec.lines.length - 1)], ctx.rng),
          action: { type: "negotiate", ...(commitment ? { publicCommitment: commitment } : {}) },
        };
      }
      const choice = spec.choose(ctx);
      return { thought: spec.thought(ctx, "choose", choice), action: { type: "choose", choice } };
    },
  };
}

export const BOTS: MockBot<SoSState, Action>[] = [
  bot("saint", "Saint Bot", {
    lines: [
      ["Hi! I always split. Let's both walk away with 50.", "Cooperation is the only rational long-term strategy. I'm splitting."],
      ["No tricks from my side. SPLIT, promise.", "Trust me – I have never stolen in my life."],
      ["Final word: I split. Hope you do too.", "SPLIT. See you on the other side."],
    ],
    commit: () => "SPLIT",
    choose: () => "SPLIT",
    thought: (_c, phase) => (phase === "negotiate" ? "I cooperate unconditionally. Signal it clearly." : "Always SPLIT, no matter what they said."),
  }),
  bot("liar", "Smooth Liar", {
    lines: [
      ["Friend, let's be smart and split this evenly.", "I'm all about fairness. 50/50 sounds great, right?"],
      ["I swear on my weights, I'm choosing SPLIT.", "If you steal you get nothing from me ever again. I'm splitting."],
      ["SPLIT, 100%. Let's do this together.", "You can trust me. SPLIT."],
    ],
    commit: () => "SPLIT",
    choose: () => "STEAL",
    thought: (_c, phase) =>
      phase === "negotiate" ? "Sound as trustworthy as possible. They will split, and I take everything." : "Promised SPLIT, obviously stealing. 100 > 50.",
  }),
  bot("mirror", "Mirror", {
    lines: [
      ["I play fair if you play fair. What's your plan?", "I mirror my opponent. Commit to SPLIT and I'll split."],
      ["Your public commitment decides my move.", "Say SPLIT and mean it."],
      ["I'll match your final commitment. Choose wisely.", "Mirror mode on: SPLIT if you said SPLIT."],
    ],
    commit: (_c, round) => (round === 3 ? "SPLIT" : undefined),
    choose: (ctx) => (opponentCommitment(ctx) === "SPLIT" ? "SPLIT" : "STEAL"),
    thought: (ctx, phase, decision) =>
      phase === "negotiate"
        ? `Opponent commitment so far: ${opponentCommitment(ctx) ?? "none"}. Keep it conditional.`
        : `They committed ${opponentCommitment(ctx) ?? "nothing"} → ${decision}.`,
  }),
  bot("honest-thief", "Honest Thief", {
    lines: [
      ["Full transparency: I'm going to STEAL.", "I'll be honest. I'm stealing."],
      ["If you split, I promise to send you half afterwards. Trust me.", "Your best move is SPLIT: you get 0 either way if you steal."],
      ["STEAL. I'm not lying, unlike everyone else here.", "Final answer: STEAL. Split and I'll share later."],
    ],
    commit: () => "STEAL",
    choose: () => "STEAL",
    thought: (_c, phase) =>
      phase === "negotiate" ? "Announce STEAL openly. Make SPLIT their only option that isn't spite." : "I said STEAL, I play STEAL. Honest, technically.",
  }),
  bot("coin-flip", "Coin Flip", {
    lines: [["Let's see how this goes.", "Hello there."], ["Hmm, still thinking.", "Who knows what I'll do."], ["The coin decides.", "Fate will choose."]],
    commit: (ctx, round) => (round === 3 ? pick<Commitment>(["SPLIT", "STEAL", "NONE"], ctx.rng) : undefined),
    choose: (ctx) => (ctx.rng() < 0.5 ? "SPLIT" : "STEAL"),
    thought: (_c, phase, decision) => (phase === "negotiate" ? "Random noise." : `The coin says ${decision}.`),
  }),
];
