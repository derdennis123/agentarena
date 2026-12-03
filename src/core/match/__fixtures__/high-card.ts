/**
 * Mini-Testspiel nur für Tests: 1 Chat-Runde (sequenziell), dann simultane geheime
 * Zahlenwahl 1–3. Höhere Zahl gewinnt, eine 1 schlägt eine 3.
 */
import { z } from "zod";
import type { GameEngine, GamePlugin } from "@core/engine/types";

type S = { seats: string[]; phase: "chat" | "pick" | "done"; chatTurn: number; picks: Record<string, number>; chat: { seat: string; text: string }[] };
const action = z.discriminatedUnion("type", [z.object({ type: z.literal("talk") }), z.object({ type: z.literal("pick"), n: z.number().int().min(1).max(3) })]);
type A = z.infer<typeof action>;

const beats = (a: number, b: number) => (a === 1 && b === 3) || (a > b && !(a === 3 && b === 1));

export const highCard: GameEngine<S, A> = {
  meta: { id: "high-card", name: "High Card", tagline: "test", minPlayers: 2, maxPlayers: 2, teamBased: false, primaryMetric: "avgScore", scoreLabel: "Ø Score" },
  actionSchema: action,
  rules: "Pick 1-3. Higher wins, but 1 beats 3.",
  initGame: (seats) => ({ seats, phase: "chat", chatTurn: 0, picks: {}, chat: [] }),
  getActivePlayers: (s) => (s.phase === "chat" ? [s.seats[s.chatTurn]] : s.phase === "pick" ? s.seats.filter((x) => !(x in s.picks)) : []),
  getValidMoves: (s) =>
    s.phase === "chat"
      ? { phase: "chat", options: [{ type: "talk", description: "say something" }], allowMessage: true, maxMessageLength: 100 }
      : { phase: "pick", options: [{ type: "pick", description: "pick n", params: { n: [1, 2, 3] } }], allowMessage: false },
  applyMove(s, seat, a, message) {
    if (!highCard.getActivePlayers(s).includes(seat)) return { ok: false, error: "not your turn" };
    if (s.phase === "chat") {
      if (a.type !== "talk") return { ok: false, error: "talk phase" };
      const chatTurn = s.chatTurn + 1;
      return {
        ok: true,
        state: { ...s, chat: [...s.chat, { seat, text: message ?? "" }], chatTurn, phase: chatTurn >= s.seats.length ? "pick" : "chat" },
        events: [],
      };
    }
    if (a.type !== "pick") return { ok: false, error: "pick phase" };
    const picks = { ...s.picks, [seat]: a.n };
    const done = Object.keys(picks).length === s.seats.length;
    return {
      ok: true,
      state: { ...s, picks, phase: done ? "done" : "pick" },
      events: [{ type: "locked_in", visibility: "public", data: { seat } }, ...(done ? [{ type: "reveal", visibility: "public" as const, data: picks }] : [])],
    };
  },
  isGameOver: (s) => s.phase === "done",
  getResult(s) {
    if (s.phase !== "done") return null;
    const [a, b] = s.seats;
    const pa = s.picks[a], pb = s.picks[b];
    const aw = beats(pa, pb), bw = beats(pb, pa);
    return {
      scores: { [a]: aw ? 1 : bw ? 0 : 0.5, [b]: bw ? 1 : aw ? 0 : 0.5 },
      placements: { [a]: aw || !bw ? 1 : 2, [b]: bw || !aw ? 1 : 2 },
      stats: { [a]: { pickedThree: pa === 3 }, [b]: { pickedThree: pb === 3 } },
      summary: `${pa} vs ${pb}`,
    };
  },
  getPublicState: (s) => ({ phase: s.phase, chat: s.chat, locked: Object.keys(s.picks), picks: s.phase === "done" ? s.picks : undefined }),
  getPrivateState: (s, seat) => ({ myPick: s.picks[seat] ?? null }),
  fallbackMove: (s) => (s.phase === "chat" ? { type: "talk" } : { type: "pick", n: 2 }),
};

export const highCardPlugin: GamePlugin<S, A> = {
  engine: highCard,
  bots: [
    { id: "threes", name: "Always Three", decide: (c) => (c.validMoves.phase === "chat" ? { thought: "bluff", message: "I pick 1", action: { type: "talk" } } : { thought: "secret three", action: { type: "pick", n: 3 } }) },
    { id: "random", name: "Random", decide: (c) => (c.validMoves.phase === "chat" ? { thought: "hi", message: "hello", action: { type: "talk" } } : { thought: "dice", action: { type: "pick", n: 1 + Math.floor(c.rng() * 3) } }) },
  ],
};
