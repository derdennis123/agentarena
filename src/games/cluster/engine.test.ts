import { describe, expect, it } from "vitest";
import { makeRng } from "@core/engine/rng";
import type { Seat } from "@core/engine/types";
import { actionSchema } from "./actions";
import { BOTS } from "./bots";
import { ALL_LINKS, clusterEngine as E, linkId, longestChain, NEIGHBORS, victoryPoints, type ClusterState } from "./engine";

const seats = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

function apply(s: ClusterState, seat: Seat, action: unknown, message?: string): ClusterState {
  const r = E.applyMove(s, seat, actionSchema.parse(action), message);
  if (!r.ok) throw new Error(`${seat}: ${r.error}`);
  return r.state;
}

function setupAll(s: ClusterState): ClusterState {
  while (s.phase === "setup") s = apply(s, s.setupQueue[0], E.fallbackMove(s, s.setupQueue[0]));
  return s;
}

/** Puts the game into the trade phase of `seat` with a given hand. */
function atTrade(s: ClusterState, seat: Seat, hands: Partial<Record<Seat, Partial<ClusterState["hands"][Seat]>>> = {}): ClusterState {
  const full = Object.fromEntries(s.seats.map((x) => [x, { GPU: 0, Power: 0, Data: 0, Cooling: 0, Talent: 0, ...(hands[x] ?? {}) }]));
  return { ...s, phase: "trade", active: seat, offer: null, offersThisTurn: 0, hands: full as ClusterState["hands"] };
}

describe("cluster engine", () => {
  it("builds a 19-tile hex map with symmetric adjacency and 42 links", () => {
    const s = E.initGame(seats(3), "geo");
    expect(s.tiles).toHaveLength(19);
    expect(s.tiles.filter((t) => !t.res)).toHaveLength(1);
    expect(ALL_LINKS).toHaveLength(42);
    for (const [a, ns] of Object.entries(NEIGHBORS)) for (const b of ns) expect(NEIGHBORS[b]).toContain(a);
    expect(Object.values(NEIGHBORS).map((n) => n.length).sort()).toContain(6);
    expect(s.outage).toBe(s.tiles.find((t) => !t.res)!.id);
  });

  it("is deterministic from the seed", () => {
    expect(E.initGame(seats(4), "det")).toEqual(E.initGame(seats(4), "det"));
    expect(E.initGame(seats(4), "det").tiles).not.toEqual(E.initGame(seats(4), "other").tiles);
  });

  it("setup runs in snake order and grants starting resources", () => {
    let s = E.initGame(seats(3), "setup");
    const order: string[] = [];
    while (s.phase === "setup") {
      order.push(s.setupQueue[0]);
      s = apply(s, s.setupQueue[0], E.fallbackMove(s, s.setupQueue[0]));
    }
    expect(order).toEqual(["p0", "p1", "p2", "p2", "p1", "p0"]);
    expect(s.buildings).toHaveLength(6);
    expect(Object.keys(s.links)).toHaveLength(6);
    expect(s.round).toBe(1);
    expect(s.active).toBe("p0");
  });

  it("rejects setup links that do not touch the tile and racks on full tiles", () => {
    const s = E.initGame(seats(3), "setup-bad");
    const tile = s.tiles.find((t) => t.res)!.id;
    const far = ALL_LINKS.find((l) => !l.split("-").includes(tile))!;
    expect(E.applyMove(s, "p0", { type: "place", tile, link: far }).ok).toBe(false);
    const dead = s.tiles.find((t) => !t.res)!.id;
    expect(E.applyMove(s, "p0", { type: "place", tile: dead, link: linkId(dead, NEIGHBORS[dead][0]) }).ok).toBe(false);
  });

  it("caps negotiation at 2 offers per turn, with one counter each", () => {
    let s = atTrade(setupAll(E.initGame(seats(3), "trade")), "p0", { p0: { GPU: 3 }, p1: { Data: 3 } });
    s = apply(s, "p0", { type: "propose", to: "p1", give: { GPU: 1 }, get: { Data: 1 } }, "deal?");
    expect(E.getActivePlayers(s)).toEqual(["p1"]);
    s = apply(s, "p1", { type: "respond", answer: "counter", give: { Data: 1 }, get: { GPU: 2 } });
    expect(E.getActivePlayers(s)).toEqual(["p0"]);
    // no counter on a counter
    expect(E.applyMove(s, "p0", { type: "respond", answer: "counter", give: { GPU: 1 }, get: { Data: 1 } }).ok).toBe(false);
    s = apply(s, "p0", { type: "respond", answer: "accept" });
    expect(s.hands.p0).toMatchObject({ GPU: 1, Data: 1 });
    expect(s.hands.p1).toMatchObject({ GPU: 2, Data: 2 });
    expect(s.phase).toBe("trade");
    s = apply(s, "p0", { type: "propose", to: "p2", give: { GPU: 1 }, get: { Talent: 1 } });
    s = apply(s, "p2", { type: "respond", answer: "reject" });
    expect(s.phase).toBe("build"); // cap reached
  });

  it("refuses offers you cannot pay and accepting without the cards", () => {
    let s = atTrade(setupAll(E.initGame(seats(3), "trade2")), "p0", { p0: { GPU: 1 } });
    expect(E.applyMove(s, "p0", { type: "propose", to: "p1", give: { GPU: 2 }, get: { Data: 1 } }).ok).toBe(false);
    s = apply(s, "p0", { type: "propose", to: "p1", give: { GPU: 1 }, get: { Data: 1 } });
    expect(E.applyMove(s, "p1", { type: "respond", answer: "accept" }).ok).toBe(false);
  });

  it("builds need resources, network connection and capacity; bank trades 4:1", () => {
    let s = setupAll(E.initGame(seats(3), "build"));
    const myLink = Object.entries(s.links).find(([, o]) => o === "p0")![0];
    const [a, b] = myLink.split("-");
    const myRack = s.buildings.find((x) => x.owner === "p0")!.tile;
    const target = [a, b].find((t) => t !== myRack)!;
    s = { ...atTrade(s, "p0", { p0: { GPU: 6, Power: 2, Cooling: 3, Talent: 1, Data: 1 } }), phase: "build" };
    const unconnected = s.tiles.find((t) => t.res && !Object.keys(s.links).some((l) => l.split("-").includes(t.id)) && !s.buildings.some((x) => x.tile === t.id))!.id;
    expect(E.applyMove(s, "p0", { type: "build", builds: [{ kind: "rack", tile: unconnected }] }).ok).toBe(false);
    const tgtTile = s.tiles.find((t) => t.id === target)!;
    const r = E.applyMove(s, "p0", {
      type: "build",
      builds: [
        { kind: "bank", give: "GPU", get: "Data" },
        ...(tgtTile.res && s.buildings.filter((x) => x.tile === target).length < 2 ? [{ kind: "rack" as const, tile: target }] : []),
        { kind: "hyperscale", tile: myRack },
      ],
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state.buildings.find((x) => x.tile === myRack && x.owner === "p0")!.kind).toBe("hyperscale");
      expect(r.state.active).toBe("p1"); // turn ended
    }
  });

  it("gives Largest Backbone to the first chain of 5 links, and only a longer chain takes it", () => {
    const s0 = setupAll(E.initGame(seats(3), "bb"));
    // hand-crafted chain for p1: T1-T2-T3-T7-T12-T16
    const chain = ["T1-T2", "T2-T3", "T3-T7", "T7-T12", "T12-T16"];
    for (const l of chain) expect(ALL_LINKS).toContain(l);
    let s: ClusterState = { ...s0, links: Object.fromEntries(chain.map((l) => [l, "p1"])), phase: "build", active: "p1", buildings: [] };
    expect(longestChain(s, "p1")).toBe(5);
    s = apply(s, "p1", { type: "build", builds: [] });
    expect(s.backbone).toBe("p1");
    expect(victoryPoints(s, "p1")).toBe(2);
  });

  it("outage blocks production on its tile and allows stealing from players there", () => {
    let s = setupAll(E.initGame(seats(3), "outage"));
    const victimTile = s.buildings.find((b) => b.owner === "p1")!.tile;
    s = { ...s, phase: "outage", active: "p0", hands: { ...s.hands, p1: { GPU: 0, Power: 0, Data: 5, Cooling: 0, Talent: 0 } } };
    expect(E.applyMove(s, "p0", { type: "move_outage", tile: s.outage }).ok).toBe(false);
    const r = E.applyMove(s, "p0", { type: "move_outage", tile: victimTile, stealFrom: "p1" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.state.hands.p1.Data).toBe(4);
      expect(r.events.find((e) => e.type === "steal_detail")!.visibility).toEqual({ only: ["p0", "p1"] });
      expect(r.state.phase).toBe("trade");
    }
  });

  it("keeps hands private in the public state until the end", () => {
    const s = setupAll(E.initGame(seats(4), "priv"));
    const pub = E.getPublicState(s) as any;
    expect(pub.hands).toBeNull();
    expect(Object.values(pub.handSizes).every((n) => typeof n === "number")).toBe(true);
  });

  it("normalizes LLM casing in actions", () => {
    expect(actionSchema.parse({ type: "Build", builds: [{ kind: "Rack", tile: "t7" }, { kind: "bank", give: "gpu", get: "talent" }] })).toEqual({ type: "build", builds: [{ kind: "rack", tile: "T7" }, { kind: "bank", give: "GPU", get: "Talent" }] });
    expect(actionSchema.parse({ type: "propose", to: "P2", give: { gpu: 1, data: 0 }, get: { POWER: "2" } })).toEqual({ type: "propose", to: "p2", give: { GPU: 1 }, get: { Power: 2 } });
  });

  it("house bots and fallbacks always finish legally", () => {
    const winners: Record<string, number> = {};
    for (let i = 0; i < 60; i++) {
      let s = E.initGame(seats(3 + (i % 2)), `sim-${i}`);
      let g = 0;
      while (!E.isGameOver(s) && g++ < 3000) {
        for (const seat of E.getActivePlayers(s)) {
          const bot = BOTS[(Number(seat.slice(1)) + i) % BOTS.length];
          const env = i % 5 === 0 ? { action: E.fallbackMove(s, seat) } : bot.decide({ seat, state: s, privateState: E.getPrivateState(s, seat), publicState: E.getPublicState(s), validMoves: E.getValidMoves(s, seat), rng: makeRng(`${i}:${g}:${seat}`) });
          s = apply(s, seat, env.action, (env as { message?: string }).message);
        }
      }
      expect(E.isGameOver(s)).toBe(true);
      const r = E.getResult(s)!;
      expect(Math.min(...Object.values(r.placements))).toBe(1);
      for (const w of s.winner!) winners[w] = (winners[w] ?? 0) + 1;
    }
    expect(Object.keys(winners).length).toBeGreaterThanOrEqual(3);
  });
});
