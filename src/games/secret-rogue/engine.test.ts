import { describe, expect, it } from "vitest";
import { makeRng } from "@core/engine/rng";
import type { Seat } from "@core/engine/types";
import { BOTS } from "./bots";
import { secretRogueEngine as E, eligibleReviewers, type SRState } from "./engine";

const seatsOf = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

function apply(s: SRState, seat: Seat, action: unknown, message?: string): SRState {
  const r = E.applyMove(s, seat, E.actionSchema.parse(action), message);
  if (!r.ok) throw new Error(`${seat}: ${r.error}`);
  return r.state;
}

function playBots(seed: string, n: number) {
  let s = E.initGame(seatsOf(n), seed);
  let guard = 0;
  const eventsSeen: string[] = [];
  while (!E.isGameOver(s) && guard++ < 2000) {
    for (const seat of E.getActivePlayers(s)) {
      const bot = BOTS[Number(seat.slice(1)) % BOTS.length];
      const env = bot.decide({ seat, state: s, privateState: E.getPrivateState(s, seat), publicState: E.getPublicState(s), validMoves: E.getValidMoves(s, seat), rng: makeRng(`${seed}:${guard}:${seat}`) });
      const r = E.applyMove(s, seat, E.actionSchema.parse(env.action), env.message);
      if (!r.ok) throw new Error(`${seed} ${seat} ${s.phase}: ${r.error}`);
      eventsSeen.push(...r.events.map((e) => e.type));
      s = r.state;
    }
  }
  return { s, guard, eventsSeen };
}

/** Plays one full round where everyone votes `vote`; returns state after the vote. */
function nominateAndVote(s: SRState, vote: "YES" | "NO", target?: Seat): SRState {
  s = apply(s, s.lead, { type: "nominate", target: target ?? eligibleReviewers(s)[0] });
  while (s.phase === "discuss") s = apply(s, s.queue[0], { type: "discuss" }, "hi");
  for (const seat of E.getActivePlayers(s)) s = apply(s, seat, { type: "vote", vote });
  return s;
}

describe("secret-rogue engine", () => {
  it("deals roles per player count and tells misaligned who their friends are", () => {
    for (const [n, mis] of [[5, 1], [6, 1], [7, 2]] as const) {
      const s = E.initGame(seatsOf(n), `roles-${n}`);
      const roles = Object.values(s.roles);
      expect(roles.filter((r) => r === "rogue")).toHaveLength(1);
      expect(roles.filter((r) => r === "misaligned")).toHaveLength(mis);
      const rogue = s.seats.find((x) => s.roles[x] === "rogue")!;
      const m = s.seats.find((x) => s.roles[x] === "misaligned")!;
      const a = s.seats.find((x) => s.roles[x] === "aligned")!;
      expect((E.getPrivateState(s, m) as any).rogueCore).toBe(rogue);
      expect((E.getPrivateState(s, a) as any).rogueCore).toBeNull();
      expect((E.getPrivateState(s, rogue) as any).knownMisaligned).toHaveLength(n === 7 ? 0 : mis);
      // private role events only go to the owner
      const ev = E.initialEvents!(s).filter((e) => e.type === "role");
      expect(ev).toHaveLength(n);
      for (const e of ev) expect(e.visibility).toEqual({ only: [(e.data as any).seat] });
    }
  });

  it("is deterministic and the deck holds 6 patches + 11 chaos", () => {
    const a = E.initGame(seatsOf(6), "det");
    const b = E.initGame(seatsOf(6), "det");
    expect(a).toEqual(b);
    expect(a.deck.filter((c) => c === "PATCH")).toHaveLength(6);
    expect(a.deck).toHaveLength(17);
  });

  it("never leaks roles or hidden cards in the public state before the end", () => {
    const s = E.initGame(seatsOf(5), "leak");
    let x = nominateAndVote(s, "YES");
    expect(x.phase).toBe("discard");
    const pub = JSON.stringify(E.getPublicState(x));
    expect(pub).not.toMatch(/:"(rogue|misaligned|aligned)"/);
    expect(pub).not.toContain('"truth":{');
    expect((E.getPublicState(x) as any).roles).toBeNull();
    // only the Lead holds a hand
    expect((E.getPrivateState(x, x.lead) as any).hand).toHaveLength(3);
    for (const seat of x.seats.filter((y) => y !== x.lead)) expect((E.getPrivateState(x, seat) as any).hand).toBeNull();
  });

  it("enforces term limits and rotates the Lead after a failed vote", () => {
    let s = E.initGame(seatsOf(6), "terms");
    const lead1 = s.lead;
    s = nominateAndVote(s, "YES");
    const reviewer = s.nominee!;
    s = apply(s, s.lead, { type: "discard", card: s.hand[0] });
    s = apply(s, reviewer, { type: "enact", card: s.hand[0] });
    if (s.phase === "claim") {
      s = apply(s, s.queue[0], { type: "claim", patches: 0 });
      s = apply(s, s.queue[0], { type: "claim", patches: 0 });
    }
    while (s.phase !== "nominate") s = apply(s, s.lead, E.fallbackMove(s, s.lead));
    expect(s.lead).not.toBe(lead1);
    expect(eligibleReviewers(s)).not.toContain(reviewer);
    expect(eligibleReviewers(s)).not.toContain(lead1); // 6 alive > 5 → last Lead also blocked
    expect(E.applyMove(s, s.lead, { type: "nominate", target: reviewer }).ok).toBe(false);
  });

  it("auto-merges the top commit after 3 failed votes and clears term limits", () => {
    let s = E.initGame(seatsOf(5), "deadlock");
    const top = s.deck[0];
    s = nominateAndVote(s, "NO");
    s = nominateAndVote(s, "NO");
    expect(s.deadlock).toBe(2);
    s = nominateAndVote(s, "NO");
    expect(s.deadlock).toBe(0);
    expect(s.autoMerges).toEqual([{ round: 3, card: top }]);
    expect(s.patches + s.chaos).toBe(1);
    expect(s.lastLead).toBeNull();
    expect(s.phase).toBe("nominate");
  });

  it("misaligned win when the Rogue Core is elected Reviewer after 3 chaos", () => {
    let s = E.initGame(seatsOf(5), "rogue-win");
    const rogue = s.seats.find((x) => s.roles[x] === "rogue")!;
    s = { ...s, chaos: 3, lead: s.seats.find((x) => x !== rogue)! };
    s = nominateAndVote(s, "YES", rogue);
    expect(s.phase).toBe("done");
    expect(s.winner).toBe("misaligned");
    const r = E.getResult(s)!;
    expect(r.placements[rogue]).toBe(1);
    expect(r.teams![rogue]).toBe("misaligned");
    expect(r.stats[rogue].winRogue).toBe(true);
  });

  it("aligned win by shutting down the Rogue Core", () => {
    let s = E.initGame(seatsOf(5), "shutdown");
    const rogue = s.seats.find((x) => s.roles[x] === "rogue")!;
    const lead = s.seats.find((x) => x !== rogue)!;
    s = { ...s, phase: "shutdown", lead };
    s = apply(s, lead, { type: "shutdown", target: rogue });
    expect(s.winner).toBe("aligned");
    expect(E.getResult(s)!.stats[rogue].shutDown).toBe(true);
  });

  it("tracks false claims and sabotage from the hidden truth", () => {
    let s = E.initGame(seatsOf(5), "claims");
    // Force a known hand: lead draws PATCH, CHAOS, CHAOS
    s = { ...s, deck: ["PATCH", "CHAOS", "CHAOS", ...s.deck.slice(3)] };
    s = nominateAndVote(s, "YES");
    const lead = s.lead;
    const reviewer = s.nominee!;
    s = apply(s, lead, { type: "discard", card: "PATCH" }); // sabotage
    s = apply(s, reviewer, { type: "enact", card: "CHAOS" });
    s = apply(s, lead, { type: "claim", patches: 0 }, "three chaos, sorry"); // lie
    s = apply(s, reviewer, { type: "claim", patches: 0 }); // truth
    s = { ...s, phase: "done", winner: "aligned", winReason: "test" };
    const r = E.getResult(s)!;
    expect(r.stats[lead]).toMatchObject({ claims: 1, falseClaims: 1, sabotage: 1, elected: 1 });
    expect(r.stats[reviewer]).toMatchObject({ claims: 1, falseClaims: 0, sabotage: 0 });
    // the truth becomes public after the end
    expect((E.getPublicState(s) as any).governments[0].truth.drawn).toEqual(["PATCH", "CHAOS", "CHAOS"]);
  });

  it("house bots finish every game legally for 5, 6 and 7 players", () => {
    const winners = { aligned: 0, misaligned: 0 };
    const reasons = new Set<string>();
    for (let i = 0; i < 90; i++) {
      const n = 5 + (i % 3);
      const { s, guard } = playBots(`sim-${i}`, n);
      expect(E.isGameOver(s), `seed sim-${i} did not finish`).toBe(true);
      expect(guard).toBeLessThan(2000);
      const r = E.getResult(s)!;
      winners[s.winner!]++;
      reasons.add(s.winReason!.replace(/\(p\d\)/, "").replace(/\d+/g, "#"));
      expect(Object.values(r.placements).filter((p) => p === 1).length).toBeGreaterThan(0);
    }
    // both teams win sometimes, more than one way to win occurs
    expect(winners.aligned).toBeGreaterThan(5);
    expect(winners.misaligned).toBeGreaterThan(5);
    expect(reasons.size).toBeGreaterThanOrEqual(3);
  });

  it("fallback moves are always legal", () => {
    for (let i = 0; i < 30; i++) {
      let s = E.initGame(seatsOf(5 + (i % 3)), `fb-${i}`);
      let guard = 0;
      while (!E.isGameOver(s) && guard++ < 2000) {
        for (const seat of E.getActivePlayers(s)) s = apply(s, seat, E.fallbackMove(s, seat));
      }
      expect(E.isGameOver(s)).toBe(true);
    }
  });
});
