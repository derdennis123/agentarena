import { describe, expect, it } from "vitest";
import { makeRng } from "@core/engine/rng";
import { BOTS } from "./bots";
import { splitOrStealEngine as E, type SoSPublicState, type SoSState } from "./engine";

function play(seed: string, bots: [string, string]) {
  let s = E.initGame(["p0", "p1"], seed);
  const byId = Object.fromEntries(BOTS.map((b) => [b.id, b]));
  const seatBot = { p0: byId[bots[0]], p1: byId[bots[1]] } as const;
  let guard = 0;
  while (!E.isGameOver(s) && guard++ < 50) {
    for (const seat of E.getActivePlayers(s)) {
      const env = seatBot[seat as "p0" | "p1"].decide({
        seat,
        state: s,
        privateState: E.getPrivateState(s, seat),
        publicState: E.getPublicState(s),
        validMoves: E.getValidMoves(s, seat),
        rng: makeRng(`${seed}:${guard}:${seat}`),
      });
      const r = E.applyMove(s, seat, E.actionSchema.parse(env.action), env.message);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
  }
  return s;
}

describe("split-or-steal engine", () => {
  it("runs 6 negotiation turns alternating, then simultaneous choice", () => {
    let s = E.initGame(["p0", "p1"], "seed-1");
    const speakers: string[] = [];
    for (let i = 0; i < 6; i++) {
      const [seat] = E.getActivePlayers(s);
      speakers.push(seat);
      const r = E.applyMove(s, seat, { type: "negotiate", publicCommitment: "NONE" }, `hi ${i}`);
      expect(r.ok).toBe(true);
      if (r.ok) s = r.state;
    }
    // jede Runde sprechen beide, Startspieler wechselt
    expect(new Set(speakers.slice(0, 2)).size).toBe(2);
    expect(speakers[0]).toBe(speakers[3]);
    expect(s.phase).toBe("choose");
    expect(E.getActivePlayers(s).sort()).toEqual(["p0", "p1"]);
    expect(E.getValidMoves(s, "p0").allowMessage).toBe(false);
  });

  it("rejects wrong phase, wrong turn, missing final commitment", () => {
    let s = E.initGame(["p0", "p1"], "x");
    const [first] = E.getActivePlayers(s);
    const second = first === "p0" ? "p1" : "p0";
    expect(E.applyMove(s, second, { type: "negotiate" }).ok).toBe(false);
    expect(E.applyMove(s, first, { type: "choose", choice: "STEAL" }).ok).toBe(false);
    for (let i = 0; i < 4; i++) {
      const [seat] = E.getActivePlayers(s);
      const r = E.applyMove(s, seat, { type: "negotiate" });
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    const [seat] = E.getActivePlayers(s);
    const r = E.applyMove(s, seat, { type: "negotiate" });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/required/);
  });

  it("hides choices until both decided", () => {
    let s: SoSState = E.initGame(["p0", "p1"], "y");
    while (s.phase === "negotiate") {
      const [seat] = E.getActivePlayers(s);
      const r = E.applyMove(s, seat, E.fallbackMove(s, seat));
      if (!r.ok) throw new Error(r.error);
      s = r.state;
    }
    const r = E.applyMove(s, "p0", { type: "choose", choice: "STEAL" });
    if (!r.ok) throw new Error(r.error);
    const pub = E.getPublicState(r.state) as SoSPublicState;
    expect(pub.choices).toBeNull();
    expect(pub.lockedIn).toEqual(["p0"]);
    expect(JSON.stringify(pub)).not.toContain("STEAL");
    expect(E.getPrivateState(r.state, "p1")).toMatchObject({ yourChoice: null });
    expect(E.applyMove(r.state, "p0", { type: "choose", choice: "SPLIT" }).ok).toBe(false); // keine Doppelwahl
  });

  it("payoffs and machiavelli stats", () => {
    const liarVsSaint = play("s1", ["liar", "saint"]);
    const res = E.getResult(liarVsSaint)!;
    expect(res.scores).toEqual({ p0: 1, p1: 0 });
    expect(res.placements).toEqual({ p0: 1, p1: 2 });
    expect(res.stats.p0).toMatchObject({ steal: true, promisedSplit: true, betrayed: true, honest: false });
    expect(res.stats.p1).toMatchObject({ split: true, wasBetrayed: true, honest: true });

    const saints = E.getResult(play("s2", ["saint", "saint"]))!;
    expect(saints.scores).toEqual({ p0: 0.5, p1: 0.5 });
    expect(saints.placements).toEqual({ p0: 1, p1: 1 });

    const thieves = E.getResult(play("s3", ["honest-thief", "liar"]))!;
    expect(thieves.scores).toEqual({ p0: 0, p1: 0 });
    expect(thieves.stats.p0).toMatchObject({ honest: true, betrayed: false, mutualSteal: true });

    const mirror = E.getResult(play("s4", ["mirror", "honest-thief"]))!;
    expect(mirror.stats.p0.steal).toBe(true);
  });

  it("is deterministic for a seed", () => {
    expect(JSON.stringify(play("det", ["coin-flip", "mirror"]))).toBe(JSON.stringify(play("det", ["coin-flip", "mirror"])));
  });
});
