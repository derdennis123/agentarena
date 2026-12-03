import type { GameEngine, GameEvent, GameResult, Seat, ValidMoves } from "@core/engine/types";
import { hashSeed, nextRandom } from "@core/engine/rng";
import { actionSchema, RESOURCES, type Action, type Bundle, type BuildItem, type Res } from "./actions";
import { RULES } from "./rules";

export const VP_TO_WIN = 10;
export const MAX_ROUNDS = 20;
export const MAX_OFFERS = 2;
export const HAND_LIMIT = 9;
export const BACKBONE_MIN = 5;
export const MAX_MESSAGE = 300;
export const LIMITS = { fiber: 12, rack: 5, hyperscale: 3, release: 2 } as const;
export const COSTS: Record<"fiber" | "rack" | "hyperscale" | "release", Bundle> = {
  fiber: { Power: 1, Data: 1 },
  rack: { GPU: 1, Power: 1, Cooling: 1 },
  hyperscale: { GPU: 2, Cooling: 2, Talent: 1 },
  release: { Data: 2, Talent: 2 },
};

export type Hand = Record<Res, number>;
export interface Tile {
  id: string;
  q: number;
  r: number;
  res: Res | null;
  yield: 1 | 2;
}
export interface Building {
  tile: string;
  owner: Seat;
  kind: "rack" | "hyperscale";
}
export type EventCard = { kind: "demand"; res: [Res, Res] } | { kind: "outage" };
export interface Offer {
  from: Seat;
  to: Seat;
  give: Bundle;
  get: Bundle;
  /** true = this is the counter-offer from `from` (the original responder) back to `to`. */
  counter: boolean;
}
export type Phase = "setup" | "outage" | "trade" | "respond" | "build" | "done";

interface SeatStats {
  offers: number;
  offersAccepted: number;
  offersReceived: number;
  acceptedAsResponder: number;
  counters: number;
  bankTrades: number;
  stolen: number;
  robbed: number;
  lostToOutage: number;
  produced: number;
}

export interface ClusterState {
  seats: Seat[];
  tiles: Tile[];
  buildings: Building[];
  links: Record<string, Seat>;
  hands: Record<Seat, Hand>;
  releases: Record<Seat, number>;
  rng: number;
  deck: EventCard[];
  event: EventCard | null;
  outage: string;
  phase: Phase;
  active: Seat;
  round: number;
  setupQueue: Seat[];
  offer: Offer | null;
  offersThisTurn: number;
  backbone: Seat | null;
  stats: Record<Seat, SeatStats>;
  lastSaid: Record<Seat, string | null>;
  winner: Seat[] | null;
  endReason: string | null;
}

// ---------------------------------------------------------------------------
// Board geometry
// ---------------------------------------------------------------------------

const DIRS = [
  [1, 0],
  [1, -1],
  [0, -1],
  [-1, 0],
  [-1, 1],
  [0, 1],
];

export function boardCoords(): { id: string; q: number; r: number }[] {
  const out: { id: string; q: number; r: number }[] = [];
  for (let r = -2; r <= 2; r++) for (let q = Math.max(-2, -r - 2); q <= Math.min(2, -r + 2); q++) out.push({ id: `T${out.length + 1}`, q, r });
  return out;
}

const COORDS = boardCoords();
const BY_ID = new Map(COORDS.map((c) => [c.id, c]));
export const NEIGHBORS: Record<string, string[]> = Object.fromEntries(
  COORDS.map((c) => [c.id, DIRS.map(([dq, dr]) => COORDS.find((o) => o.q === c.q + dq && o.r === c.r + dr)?.id).filter((x): x is string => !!x)]),
);

/** Canonical link id: lower tile number first. */
export function linkId(a: string, b: string): string {
  return Number(a.slice(1)) < Number(b.slice(1)) ? `${a}-${b}` : `${b}-${a}`;
}
export function parseLink(l: string): [string, string] | null {
  const [a, b] = l.split("-");
  if (!BY_ID.has(a) || !BY_ID.has(b) || !NEIGHBORS[a].includes(b)) return null;
  return [a, b];
}
export const ALL_LINKS = [...new Set(COORDS.flatMap((c) => NEIGHBORS[c.id].map((n) => linkId(c.id, n))))];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function shuffleState<T>(items: readonly T[], rng: number): [T[], number] {
  const a = [...items];
  let st = rng;
  for (let i = a.length - 1; i > 0; i--) {
    const [r, n] = nextRandom(st);
    st = n;
    const j = Math.floor(r * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return [a, st];
}

function freshDeck(): EventCard[] {
  const cards: EventCard[] = [];
  for (let i = 0; i < RESOURCES.length; i++) for (let j = i + 1; j < RESOURCES.length; j++) cards.push({ kind: "demand", res: [RESOURCES[i], RESOURCES[j]] }, { kind: "demand", res: [RESOURCES[i], RESOURCES[j]] });
  for (let i = 0; i < 4; i++) cards.push({ kind: "outage" });
  return cards;
}

const emptyHand = (): Hand => ({ GPU: 0, Power: 0, Data: 0, Cooling: 0, Talent: 0 });
const handSize = (h: Hand) => RESOURCES.reduce((n, r) => n + h[r], 0);
const bundleSize = (b: Bundle) => RESOURCES.reduce((n, r) => n + (b[r] ?? 0), 0);
const has = (h: Hand, b: Bundle) => RESOURCES.every((r) => h[r] >= (b[r] ?? 0));
const sub = (h: Hand, b: Bundle): Hand => Object.fromEntries(RESOURCES.map((r) => [r, h[r] - (b[r] ?? 0)])) as Hand;
const add = (h: Hand, b: Bundle): Hand => Object.fromEntries(RESOURCES.map((r) => [r, h[r] + (b[r] ?? 0)])) as Hand;
export const fmtBundle = (b: Bundle) => RESOURCES.filter((r) => (b[r] ?? 0) > 0).map((r) => `${b[r]} ${r}`).join(" + ") || "nothing";

function nextSeat(s: ClusterState, seat: Seat): Seat {
  return s.seats[(s.seats.indexOf(seat) + 1) % s.seats.length];
}

function tileOf(s: ClusterState, id: string) {
  return s.tiles.find((t) => t.id === id);
}

function buildingsOn(s: ClusterState, tile: string) {
  return s.buildings.filter((b) => b.tile === tile);
}

/** Tiles touched by a player's fiber or buildings. */
function networkTiles(s: ClusterState, seat: Seat): Set<string> {
  const set = new Set<string>();
  for (const [l, o] of Object.entries(s.links)) if (o === seat) l.split("-").forEach((t) => set.add(t));
  for (const b of s.buildings) if (b.owner === seat) set.add(b.tile);
  return set;
}

export function longestChain(s: ClusterState, seat: Seat): number {
  const edges = Object.entries(s.links)
    .filter(([, o]) => o === seat)
    .map(([l]) => l.split("-") as [string, string]);
  if (edges.length === 0) return 0;
  const adj = new Map<string, { to: string; e: number }[]>();
  edges.forEach(([a, b], e) => {
    adj.set(a, [...(adj.get(a) ?? []), { to: b, e }]);
    adj.set(b, [...(adj.get(b) ?? []), { to: a, e }]);
  });
  let best = 0;
  const used = new Set<number>();
  const dfs = (node: string, len: number) => {
    best = Math.max(best, len);
    for (const { to, e } of adj.get(node) ?? []) {
      if (used.has(e)) continue;
      used.add(e);
      dfs(to, len + 1);
      used.delete(e);
    }
  };
  for (const node of adj.keys()) dfs(node, 0);
  return best;
}

export function victoryPoints(s: ClusterState, seat: Seat): number {
  let vp = 0;
  for (const b of s.buildings) if (b.owner === seat) vp += b.kind === "hyperscale" ? 2 : 1;
  vp += s.releases[seat];
  if (s.backbone === seat) vp += 2;
  return vp;
}

function updateBackbone(s: ClusterState, events: GameEvent[]): ClusterState {
  const lengths = Object.fromEntries(s.seats.map((x) => [x, longestChain(s, x)]));
  const holderLen = s.backbone ? lengths[s.backbone] : BACKBONE_MIN - 1;
  let holder = s.backbone;
  for (const x of s.seats) if (x !== holder && lengths[x] >= BACKBONE_MIN && lengths[x] > holderLen && (holder === null || lengths[x] > lengths[holder])) holder = x;
  if (holder !== s.backbone) {
    events.push({ type: "backbone", visibility: "public", data: { seat: holder, length: holder ? lengths[holder] : 0 } });
    return { ...s, backbone: holder };
  }
  return s;
}

function count(s: ClusterState, seat: Seat, kind: "rack" | "hyperscale") {
  return s.buildings.filter((b) => b.owner === seat && b.kind === kind).length;
}
const fiberCount = (s: ClusterState, seat: Seat) => Object.values(s.links).filter((o) => o === seat).length;

export function canPlaceRack(s: ClusterState, seat: Seat, tile: string, requireNetwork: boolean): string | null {
  const t = tileOf(s, tile);
  if (!t) return `Unknown tile ${tile}.`;
  if (!t.res) return `${tile} is the Dead Zone.`;
  const on = buildingsOn(s, tile);
  if (on.length >= 2) return `${tile} already holds 2 buildings.`;
  if (on.some((b) => b.owner === seat)) return `You already have a building on ${tile}.`;
  if (requireNetwork && !networkTiles(s, seat).has(tile)) return `${tile} is not connected to your fiber network.`;
  // racks + hyperscale share the 5 rack pieces? No: hyperscale replaces a rack and frees it.
  if (count(s, seat, "rack") >= LIMITS.rack) return `You have no Server Racks left (${LIMITS.rack}).`;
  return null;
}

export function canPlaceFiber(s: ClusterState, seat: Seat, link: string, requireNetwork: boolean): string | null {
  const ends = parseLink(link);
  if (!ends) return `${link} is not a link between two neighbouring tiles.`;
  const id = linkId(...ends);
  if (s.links[id]) return `${id} is already owned by ${s.links[id]}.`;
  if (fiberCount(s, seat) >= LIMITS.fiber) return `You have no fiber left (${LIMITS.fiber}).`;
  if (requireNetwork) {
    const net = networkTiles(s, seat);
    if (!net.has(ends[0]) && !net.has(ends[1])) return `${id} does not touch your network.`;
  }
  return null;
}

/** Setup spots: legal rack tile with at least one free link touching it. */
export function setupSpots(s: ClusterState, seat: Seat): string[] {
  return s.tiles.filter((t) => !canPlaceRack(s, seat, t.id, false) && NEIGHBORS[t.id].some((n) => !s.links[linkId(t.id, n)])).map((t) => t.id);
}

function applyBuild(s: ClusterState, seat: Seat, item: BuildItem, events: GameEvent[]): ClusterState | string {
  const hand = s.hands[seat];
  const pay = (cost: Bundle): Hand | string => (has(hand, cost) ? sub(hand, cost) : `Not enough resources for ${item.kind} (needs ${fmtBundle(cost)}, you have ${fmtBundle(hand)}).`);
  switch (item.kind) {
    case "bank": {
      if (item.give === item.get) return "Bank trade must exchange two different resources.";
      const h = pay({ [item.give]: 4 });
      if (typeof h === "string") return `Bank trade needs 4 ${item.give}.`;
      events.push({ type: "bank_trade", visibility: "public", data: { seat, give: item.give, get: item.get } });
      return { ...s, hands: { ...s.hands, [seat]: add(h, { [item.get]: 1 }) }, stats: bump(s, seat, "bankTrades") };
    }
    case "fiber": {
      const err = canPlaceFiber(s, seat, item.link, true);
      if (err) return err;
      const h = pay(COSTS.fiber);
      if (typeof h === "string") return h;
      const id = linkId(...parseLink(item.link)!);
      events.push({ type: "built", visibility: "public", data: { seat, kind: "fiber", link: id } });
      return { ...s, hands: { ...s.hands, [seat]: h }, links: { ...s.links, [id]: seat } };
    }
    case "rack": {
      const err = canPlaceRack(s, seat, item.tile, true);
      if (err) return err;
      const h = pay(COSTS.rack);
      if (typeof h === "string") return h;
      events.push({ type: "built", visibility: "public", data: { seat, kind: "rack", tile: item.tile } });
      return { ...s, hands: { ...s.hands, [seat]: h }, buildings: [...s.buildings, { tile: item.tile, owner: seat, kind: "rack" }] };
    }
    case "hyperscale": {
      const b = s.buildings.find((x) => x.tile === item.tile && x.owner === seat);
      if (!b || b.kind !== "rack") return `You have no Server Rack on ${item.tile} to upgrade.`;
      if (count(s, seat, "hyperscale") >= LIMITS.hyperscale) return `You have no Hyperscale Centers left (${LIMITS.hyperscale}).`;
      const h = pay(COSTS.hyperscale);
      if (typeof h === "string") return h;
      events.push({ type: "built", visibility: "public", data: { seat, kind: "hyperscale", tile: item.tile } });
      return { ...s, hands: { ...s.hands, [seat]: h }, buildings: s.buildings.map((x) => (x === b ? { ...x, kind: "hyperscale" as const } : x)) };
    }
    case "release": {
      if (s.releases[seat] >= LIMITS.release) return `You already shipped ${LIMITS.release} Model Releases.`;
      const h = pay(COSTS.release);
      if (typeof h === "string") return h;
      events.push({ type: "built", visibility: "public", data: { seat, kind: "release" } });
      return { ...s, hands: { ...s.hands, [seat]: h }, releases: { ...s.releases, [seat]: s.releases[seat] + 1 } };
    }
  }
}

function bump(s: ClusterState, seat: Seat, key: keyof SeatStats, by = 1): Record<Seat, SeatStats> {
  return { ...s.stats, [seat]: { ...s.stats[seat], [key]: s.stats[seat][key] + by } };
}

/** Draws the next event card for `seat` and resolves production / outage discards. */
function startTurn(s0: ClusterState, seat: Seat, events: GameEvent[]): ClusterState {
  let s: ClusterState = { ...s0, active: seat, offer: null, offersThisTurn: 0 };
  if (s.deck.length === 0) {
    const [deck, rng] = shuffleState(freshDeck(), s.rng);
    s = { ...s, deck, rng };
    events.push({ type: "reshuffle", visibility: "public", data: {} });
  }
  const [card, ...deck] = s.deck;
  s = { ...s, deck, event: card };
  if (card.kind === "demand") {
    const gains: Record<Seat, Bundle> = {};
    let hands = s.hands;
    let stats = s.stats;
    for (const b of s.buildings) {
      const t = tileOf(s, b.tile)!;
      if (!t.res || !card.res.includes(t.res) || t.id === s.outage) continue;
      const n = t.yield * (b.kind === "hyperscale" ? 2 : 1);
      gains[b.owner] = { ...(gains[b.owner] ?? {}), [t.res]: (gains[b.owner]?.[t.res] ?? 0) + n };
      hands = { ...hands, [b.owner]: add(hands[b.owner], { [t.res]: n }) };
      stats = { ...stats, [b.owner]: { ...stats[b.owner], produced: stats[b.owner].produced + n } };
    }
    events.push({ type: "event", visibility: "public", data: { seat, card, gains, blocked: s.outage } });
    return { ...s, hands, stats, phase: "trade" };
  }
  // Outage: overheating hands lose half (random), then the active player moves the marker.
  events.push({ type: "event", visibility: "public", data: { seat, card } });
  let rng = s.rng;
  let hands = s.hands;
  let stats = s.stats;
  for (const x of s.seats) {
    const size = handSize(hands[x]);
    if (size <= HAND_LIMIT) continue;
    let pool = RESOURCES.flatMap((r) => Array<Res>(hands[x][r]).fill(r));
    let lost: Bundle = {};
    for (let k = 0; k < Math.floor(size / 2); k++) {
      const [v, n] = nextRandom(rng);
      rng = n;
      const i = Math.floor(v * pool.length);
      lost = { ...lost, [pool[i]]: (lost[pool[i]] ?? 0) + 1 };
      pool = pool.filter((_, j) => j !== i);
    }
    hands = { ...hands, [x]: sub(hands[x], lost) };
    stats = { ...stats, [x]: { ...stats[x], lostToOutage: stats[x].lostToOutage + bundleSize(lost) } };
    events.push({ type: "overheat", visibility: "public", data: { seat: x, lost: bundleSize(lost) } });
    events.push({ type: "overheat_detail", visibility: { only: [x] }, data: { lost } });
  }
  return { ...s, rng, hands, stats, phase: "outage" };
}

function endTurn(s: ClusterState, events: GameEvent[]): ClusterState {
  const vp = Object.fromEntries(s.seats.map((x) => [x, victoryPoints(s, x)]));
  if (vp[s.active] >= VP_TO_WIN) return finish(s, [s.active], `${s.active} reached ${vp[s.active]} VP`, events);
  const next = nextSeat(s, s.active);
  let round = s.round;
  if (next === s.seats[0]) {
    round++;
    if (round > MAX_ROUNDS) {
      const best = Math.max(...Object.values(vp));
      return finish(s, s.seats.filter((x) => vp[x] === best), `Round limit reached (${MAX_ROUNDS} rounds)`, events);
    }
    events.push({ type: "new_round", visibility: "public", data: { round } });
  }
  return startTurn({ ...s, round }, next, events);
}

function finish(s: ClusterState, winner: Seat[], reason: string, events: GameEvent[]): ClusterState {
  const next = { ...s, phase: "done" as const, winner, endReason: reason, offer: null };
  events.push({ type: "game_over", visibility: "public", data: { winner, reason, vp: Object.fromEntries(s.seats.map((x) => [x, victoryPoints(s, x)])) } });
  return next;
}

function validateOffer(s: ClusterState, from: Seat, to: Seat, give: Bundle, get: Bundle): string | null {
  if (to === from) return "You cannot trade with yourself.";
  if (!s.seats.includes(to)) return `Unknown player ${to}.`;
  if (bundleSize(give) === 0 || bundleSize(get) === 0) return "An offer must give and get at least one resource.";
  if (bundleSize(give) > 6 || bundleSize(get) > 6) return "At most 6 cards per side.";
  if (RESOURCES.some((r) => (give[r] ?? 0) > 0 && (get[r] ?? 0) > 0)) return "Do not give and get the same resource.";
  if (!has(s.hands[from], give)) return `You do not have ${fmtBundle(give)}.`;
  return null;
}

function afterOffer(s: ClusterState): ClusterState {
  return { ...s, offer: null, phase: s.offersThisTurn >= MAX_OFFERS ? "build" : "trade" };
}

function outageTargets(s: ClusterState): string[] {
  return s.tiles.filter((t) => t.id !== s.outage).map((t) => t.id);
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

export const clusterEngine: GameEngine<ClusterState, Action> = {
  meta: {
    id: "cluster",
    name: "Cluster",
    tagline: "Hex map, GPUs, power, data. Trade hard, build the biggest compute network.",
    minPlayers: 3,
    maxPlayers: 4,
    teamBased: false,
    primaryMetric: "elo",
    scoreLabel: "Avg VP",
  },
  actionSchema,
  rules: RULES,

  initGame(seats, seed) {
    if (seats.length < 3 || seats.length > 4) throw new Error("Cluster needs 3–4 players");
    let rng = hashSeed(`${seed}:cluster`);
    let res: (Res | null)[];
    [res, rng] = shuffleState<Res | null>([...Array(4).fill("GPU"), ...Array(4).fill("Power"), ...Array(4).fill("Data"), ...Array(3).fill("Cooling"), ...Array(3).fill("Talent"), null], rng);
    let yields: (1 | 2)[];
    [yields, rng] = shuffleState<1 | 2>([...Array(12).fill(1), ...Array(6).fill(2)], rng);
    let yi = 0;
    const tiles: Tile[] = COORDS.map((c, i) => ({ ...c, res: res[i], yield: res[i] ? yields[yi++] : 1 }));
    let deck: EventCard[];
    [deck, rng] = shuffleState(freshDeck(), rng);
    const dead = tiles.find((t) => !t.res)!.id;
    const statsZero = (): SeatStats => ({ offers: 0, offersAccepted: 0, offersReceived: 0, acceptedAsResponder: 0, counters: 0, bankTrades: 0, stolen: 0, robbed: 0, lostToOutage: 0, produced: 0 });
    return {
      seats: [...seats],
      tiles,
      buildings: [],
      links: {},
      hands: Object.fromEntries(seats.map((x) => [x, { GPU: 1, Power: 1, Data: 1, Cooling: 1, Talent: 1 }])),
      releases: Object.fromEntries(seats.map((x) => [x, 0])),
      rng,
      deck,
      event: null,
      outage: dead,
      phase: "setup",
      active: seats[0],
      round: 0,
      setupQueue: [...seats, ...[...seats].reverse()],
      offer: null,
      offersThisTurn: 0,
      backbone: null,
      stats: Object.fromEntries(seats.map((x) => [x, statsZero()])),
      lastSaid: Object.fromEntries(seats.map((x) => [x, null])),
      winner: null,
      endReason: null,
    };
  },

  getActivePlayers(s) {
    if (s.phase === "setup") return s.setupQueue.slice(0, 1);
    if (s.phase === "respond") return s.offer ? [s.offer.to] : [];
    if (s.phase === "done") return [];
    return [s.active];
  },

  getValidMoves(s, seat): ValidMoves {
    const none: ValidMoves = { phase: s.phase, allowMessage: false, options: [] };
    if (!clusterEngine.getActivePlayers(s).includes(seat)) return none;
    const msg = { allowMessage: true, maxMessageLength: MAX_MESSAGE };
    switch (s.phase) {
      case "setup": {
        const spots = setupSpots(s, seat);
        const ex = spots[0];
        const exLink = ex ? NEIGHBORS[ex].map((n) => linkId(ex, n)).find((l) => !s.links[l]) : undefined;
        return {
          phase: `setup (placement ${s.seats.length * 2 - s.setupQueue.length + 1}/${s.seats.length * 2})`,
          allowMessage: false,
          options: [{ type: "place", description: "Place a free Server Rack on a tile and a free Fiber link that touches it.", params: { tile: { enum: spots }, link: "Ta-Tb, one end must be your tile" }, examples: [{ type: "place", tile: ex, link: exLink }] }],
        };
      }
      case "outage": {
        const t = outageTargets(s);
        return {
          phase: "outage: move the DDoS marker",
          ...msg,
          options: [{ type: "move_outage", description: "Move the outage marker to another tile. Optionally steal 1 random card from a player (not you) with a building there.", params: { tile: { enum: t }, stealFrom: "optional seat id" }, examples: [{ type: "move_outage", tile: t[0] }] }],
        };
      }
      case "trade":
        return {
          phase: `negotiation (offer ${s.offersThisTurn + 1}/${MAX_OFFERS})`,
          ...msg,
          options: [
            { type: "propose", description: "Offer a trade to one player. give = what you hand over, get = what you want.", params: { to: { enum: s.seats.filter((x) => x !== seat) }, give: "bundle like {\"GPU\":1}", get: "bundle" }, examples: [{ type: "propose", to: s.seats.find((x) => x !== seat), give: { Power: 1 }, get: { GPU: 1 } }] },
            { type: "end_trading", description: "Stop negotiating and go to your build step.", examples: [{ type: "end_trading" }] },
          ],
        };
      case "respond": {
        const o = s.offer!;
        const counterOk = !o.counter;
        return {
          phase: o.counter ? `answer the counter-offer from ${o.from}` : `answer the offer from ${o.from}`,
          ...msg,
          options: [
            { type: "respond", description: `${o.from} gives you ${fmtBundle(o.give)} and wants ${fmtBundle(o.get)} from you. ${counterOk ? "Accept, reject or counter (once; counter give/get are from YOUR perspective)." : "Accept or reject (no further counters)."}`, params: { answer: { enum: counterOk ? ["accept", "reject", "counter"] : ["accept", "reject"] }, give: "bundle (counter only)", get: "bundle (counter only)" }, examples: [{ type: "respond", answer: "reject" }] },
          ],
        };
      }
      case "build":
        return {
          phase: "build (then your turn ends)",
          ...msg,
          options: [{ type: "build", description: `Builds and 4:1 bank trades, applied in order. Costs: fiber ${fmtBundle(COSTS.fiber)}, rack ${fmtBundle(COSTS.rack)}, hyperscale ${fmtBundle(COSTS.hyperscale)}, release ${fmtBundle(COSTS.release)}. Empty list = pass.`, params: { builds: "array of {kind:fiber,link} | {kind:rack,tile} | {kind:hyperscale,tile} | {kind:release} | {kind:bank,give,get}" }, examples: [{ type: "build", builds: [] }] }],
        };
      default:
        return none;
    }
  },

  applyMove(s, seat, action, message) {
    if (s.phase === "done") return { ok: false, error: "Game is over." };
    if (!clusterEngine.getActivePlayers(s).includes(seat)) return { ok: false, error: "It is not your turn." };
    const events: GameEvent[] = [];
    const text = (message ?? "").trim().slice(0, MAX_MESSAGE);
    const base: ClusterState = text ? { ...s, lastSaid: { ...s.lastSaid, [seat]: text } } : s;
    const wrong = (t: string) => ({ ok: false as const, error: `Phase is "${s.phase}" – use {"type":"${t}", ...}.` });

    switch (s.phase) {
      case "setup": {
        if (action.type !== "place") return wrong("place");
        const err = canPlaceRack(s, seat, action.tile, false);
        if (err) return { ok: false, error: err };
        const ends = parseLink(action.link);
        if (!ends || !ends.includes(action.tile)) return { ok: false, error: `Link must connect ${action.tile} with a neighbouring tile (neighbours: ${NEIGHBORS[action.tile].join(", ")}).` };
        const lerr = canPlaceFiber(s, seat, action.link, false);
        if (lerr) return { ok: false, error: lerr };
        const id = linkId(...ends);
        const t = tileOf(s, action.tile)!;
        let next: ClusterState = {
          ...base,
          buildings: [...s.buildings, { tile: action.tile, owner: seat, kind: "rack" }],
          links: { ...s.links, [id]: seat },
          hands: { ...s.hands, [seat]: add(s.hands[seat], { [t.res!]: 1 }) },
          setupQueue: s.setupQueue.slice(1),
        };
        events.push({ type: "placed", visibility: "public", data: { seat, tile: action.tile, link: id } });
        if (next.setupQueue.length === 0) {
          events.push({ type: "setup_done", visibility: "public", data: {} });
          next = startTurn({ ...next, round: 1 }, s.seats[0], events);
        }
        return { ok: true, events, state: next };
      }

      case "outage": {
        if (action.type !== "move_outage") return wrong("move_outage");
        if (!outageTargets(s).includes(action.tile)) return { ok: false, error: `Move the marker to a different, existing tile.` };
        let next: ClusterState = { ...base, outage: action.tile, phase: "trade" };
        events.push({ type: "outage_moved", visibility: "public", data: { seat, tile: action.tile } });
        if (action.stealFrom) {
          const v = action.stealFrom;
          if (v === seat || !buildingsOn(s, action.tile).some((b) => b.owner === v)) return { ok: false, error: `${v} has no building on ${action.tile}.` };
          const pool = RESOURCES.flatMap((r) => Array<Res>(s.hands[v][r]).fill(r));
          if (pool.length > 0) {
            const [r, rng] = nextRandom(s.rng);
            const card = pool[Math.floor(r * pool.length)];
            next = {
              ...next,
              rng,
              hands: { ...next.hands, [v]: sub(next.hands[v], { [card]: 1 }), [seat]: add(next.hands[seat], { [card]: 1 }) },
              stats: { ...next.stats, [seat]: { ...next.stats[seat], stolen: next.stats[seat].stolen + 1 }, [v]: { ...next.stats[v], robbed: next.stats[v].robbed + 1 } },
            };
            events.push({ type: "steal", visibility: "public", data: { thief: seat, victim: v } });
            events.push({ type: "steal_detail", visibility: { only: [seat, v] }, data: { thief: seat, victim: v, card } });
          } else events.push({ type: "steal", visibility: "public", data: { thief: seat, victim: v, empty: true } });
        }
        return { ok: true, events, state: next };
      }

      case "trade": {
        if (action.type === "end_trading") {
          events.push({ type: "trading_closed", visibility: "public", data: { seat } });
          return { ok: true, events, state: { ...base, phase: "build" } };
        }
        if (action.type !== "propose") return wrong("propose");
        const err = validateOffer(s, seat, action.to, action.give, action.get);
        if (err) return { ok: false, error: err };
        events.push({ type: "offer", visibility: "public", data: { from: seat, to: action.to, give: action.give, get: action.get, counter: false } });
        let stats = bump(s, seat, "offers");
        stats = { ...stats, [action.to]: { ...stats[action.to], offersReceived: stats[action.to].offersReceived + 1 } };
        return { ok: true, events, state: { ...base, stats, phase: "respond", offer: { from: seat, to: action.to, give: action.give, get: action.get, counter: false }, offersThisTurn: s.offersThisTurn + 1 } };
      }

      case "respond": {
        if (action.type !== "respond") return wrong("respond");
        const o = s.offer!;
        if (action.answer === "reject") {
          events.push({ type: "offer_rejected", visibility: "public", data: { by: seat, from: o.from } });
          return { ok: true, events, state: afterOffer(base) };
        }
        if (action.answer === "accept") {
          if (!has(s.hands[seat], o.get)) return { ok: false, error: `You cannot accept: you do not have ${fmtBundle(o.get)}.` };
          if (!has(s.hands[o.from], o.give)) {
            events.push({ type: "offer_void", visibility: "public", data: { from: o.from } });
            return { ok: true, events, state: afterOffer(base) };
          }
          const hands = { ...s.hands, [o.from]: add(sub(s.hands[o.from], o.give), o.get), [seat]: add(sub(s.hands[seat], o.get), o.give) };
          // the active player is the one whose turn it is: count "accepted" for the proposer of the accepted deal
          let stats = bump(s, o.from, "offersAccepted");
          stats = { ...stats, [seat]: { ...stats[seat], acceptedAsResponder: stats[seat].acceptedAsResponder + 1 } };
          events.push({ type: "trade_done", visibility: "public", data: { a: o.from, b: seat, aGives: o.give, bGives: o.get } });
          return { ok: true, events, state: afterOffer({ ...base, hands, stats }) };
        }
        // counter
        if (o.counter) return { ok: false, error: "Only one counter-offer per offer. Accept or reject." };
        if (!action.give || !action.get) return { ok: false, error: "A counter needs give and get (from your perspective)." };
        const err = validateOffer(s, seat, o.from, action.give, action.get);
        if (err) return { ok: false, error: err };
        events.push({ type: "offer", visibility: "public", data: { from: seat, to: o.from, give: action.give, get: action.get, counter: true } });
        return { ok: true, events, state: { ...base, stats: bump(s, seat, "counters"), offer: { from: seat, to: o.from, give: action.give, get: action.get, counter: true } } };
      }

      case "build": {
        if (action.type !== "build") return wrong("build");
        let next: ClusterState = base;
        for (const [i, item] of action.builds.entries()) {
          const r = applyBuild(next, seat, item, events);
          if (typeof r === "string") return { ok: false, error: `builds[${i}] (${item.kind}): ${r}` };
          next = r;
        }
        next = updateBackbone(next, events);
        if (action.builds.length === 0) events.push({ type: "pass", visibility: "public", data: { seat } });
        return { ok: true, events, state: endTurn(next, events) };
      }
    }
    return { ok: false, error: "Unexpected phase." };
  },

  isGameOver: (s) => s.phase === "done",

  getResult(s): GameResult | null {
    if (s.phase !== "done" || !s.winner) return null;
    const vp = Object.fromEntries(s.seats.map((x) => [x, victoryPoints(s, x)]));
    // Standard competition ranking by VP (ties share the place).
    const placements = Object.fromEntries(s.seats.map((x) => [x, 1 + s.seats.filter((y) => vp[y] > vp[x]).length]));
    const stats: GameResult["stats"] = {};
    for (const x of s.seats) {
      const st = s.stats[x];
      stats[x] = {
        win: s.winner.includes(x),
        vp: vp[x],
        racks: count(s, x, "rack"),
        hyperscale: count(s, x, "hyperscale"),
        fiber: fiberCount(s, x),
        releases: s.releases[x],
        backbone: s.backbone === x,
        longestChain: longestChain(s, x),
        ...st,
      };
    }
    return { scores: vp, placements, stats, summary: `${s.winner.join(", ")} won: ${s.endReason}` };
  },

  getPublicState: (s) => publicView(s),

  getPrivateState(s, seat) {
    const vp = victoryPoints(s, seat);
    return {
      you: seat,
      hand: s.hands[seat],
      vp,
      canAfford: Object.fromEntries((Object.keys(COSTS) as (keyof typeof COSTS)[]).map((k) => [k, has(s.hands[seat], COSTS[k])])),
      yourNetworkTiles: [...networkTiles(s, seat)].sort(),
      rackSpots: s.phase === "setup" ? setupSpots(s, seat) : s.tiles.filter((t) => !canPlaceRack(s, seat, t.id, true)).map((t) => t.id),
      fiberSpots: ALL_LINKS.filter((l) => !canPlaceFiber(s, seat, l, true)),
      piecesLeft: { fiber: LIMITS.fiber - fiberCount(s, seat), rack: LIMITS.rack - count(s, seat, "rack"), hyperscale: LIMITS.hyperscale - count(s, seat, "hyperscale"), release: LIMITS.release - s.releases[seat] },
    };
  },

  fallbackMove(s, seat): Action {
    switch (s.phase) {
      case "setup": {
        const tile = setupSpots(s, seat)[0];
        const link = NEIGHBORS[tile].map((n) => linkId(tile, n)).find((l) => !s.links[l])!;
        return { type: "place", tile, link };
      }
      case "outage":
        return { type: "move_outage", tile: outageTargets(s)[0] };
      case "trade":
        return { type: "end_trading" };
      case "respond":
        return { type: "respond", answer: "reject" };
      default:
        return { type: "build", builds: [] };
    }
  },
};

export function publicView(s: ClusterState) {
  return {
    seats: s.seats,
    phase: s.phase,
    round: s.round,
    maxRounds: MAX_ROUNDS,
    vpToWin: VP_TO_WIN,
    active: s.phase === "setup" ? (s.setupQueue[0] ?? null) : s.active,
    tiles: s.tiles,
    neighbors: NEIGHBORS,
    outage: s.outage,
    buildings: s.buildings,
    links: s.links,
    event: s.event,
    deckLeft: s.deck.length,
    offer: s.offer,
    offersThisTurn: s.offersThisTurn,
    maxOffers: MAX_OFFERS,
    handSizes: Object.fromEntries(s.seats.map((x) => [x, handSize(s.hands[x])])),
    vp: Object.fromEntries(s.seats.map((x) => [x, victoryPoints(s, x)])),
    releases: s.releases,
    longestChain: Object.fromEntries(s.seats.map((x) => [x, longestChain(s, x)])),
    backbone: s.backbone,
    costs: COSTS,
    lastSaid: s.lastSaid,
    winner: s.winner,
    endReason: s.endReason,
    hands: s.phase === "done" ? s.hands : null,
  };
}

export type ClusterPublicState = ReturnType<typeof publicView>;
