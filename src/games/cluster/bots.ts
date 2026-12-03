import type { MockBot, MoveEnvelope, Seat } from "@core/engine/types";
import { RESOURCES, type Action, type Bundle, type BuildItem, type Res } from "./actions";
import type { ClusterPublicState, ClusterState, Hand } from "./engine";

/** Cluster house bots: greedy builders with persona-specific trading. They read only public + private state. */
interface Persona {
  id: string;
  name: string;
  /** Probability to make a trade offer when something is missing. */
  tradeRate: number;
  /** Max cards given per card received when accepting. */
  generosity: number;
  /** Counter-offer greed: asks for this many cards per card given. */
  counterGreed: number;
  /** Build priority. */
  priority: Kind[];
  voice: string[];
}
type Kind = "hyperscale" | "rack" | "release" | "fiber";

const PERSONAS: Persona[] = [
  { id: "builder", name: "Builder (bot)", tradeRate: 0.2, generosity: 1, counterGreed: 0, priority: ["hyperscale", "rack", "fiber", "release"], voice: ["Racks first, questions later.", "Shipping capacity."] },
  { id: "trader", name: "Trader (bot)", tradeRate: 0.9, generosity: 1, counterGreed: 1, priority: ["rack", "hyperscale", "release", "fiber"], voice: ["Fair deal, everyone wins.", "Let's keep the market liquid."] },
  { id: "shark", name: "Shark (bot)", tradeRate: 0.6, generosity: 1, counterGreed: 2, priority: ["hyperscale", "rack", "release", "fiber"], voice: ["Supply is tight. Price is two.", "Take it or leave it."] },
  { id: "expander", name: "Expander (bot)", tradeRate: 0.5, generosity: 2, counterGreed: 1, priority: ["fiber", "rack", "hyperscale", "release"], voice: ["More fiber, more reach.", "The backbone wins games."] },
  { id: "researcher", name: "Researcher (bot)", tradeRate: 0.7, generosity: 2, counterGreed: 1, priority: ["release", "hyperscale", "rack", "fiber"], voice: ["Compute is nothing without models.", "Shipping a release soon."] },
];

const COST: Record<Kind, Bundle> = {
  fiber: { Power: 1, Data: 1 },
  rack: { GPU: 1, Power: 1, Cooling: 1 },
  hyperscale: { GPU: 2, Cooling: 2, Talent: 1 },
  release: { Data: 2, Talent: 2 },
};

interface Priv {
  you: Seat;
  hand: Hand;
  rackSpots: string[];
  fiberSpots: string[];
  piecesLeft: Record<Kind, number>;
}

const has = (h: Hand, b: Bundle) => RESOURCES.every((r) => h[r] >= (b[r] ?? 0));
const sub = (h: Hand, b: Bundle): Hand => Object.fromEntries(RESOURCES.map((r) => [r, h[r] - (b[r] ?? 0)])) as Hand;
const missing = (h: Hand, b: Bundle): Bundle => Object.fromEntries(RESOURCES.filter((r) => (b[r] ?? 0) > h[r]).map((r) => [r, (b[r] ?? 0) - h[r]]));
const size = (b: Bundle) => RESOURCES.reduce((n, r) => n + (b[r] ?? 0), 0);
const pick = <T,>(xs: T[], rng: () => number) => xs[Math.floor(rng() * xs.length)];

function tileValue(pub: ClusterPublicState, id: string, me: Seat): number {
  const t = pub.tiles.find((x) => x.id === id);
  if (!t || !t.res) return -10;
  const mine = new Set(pub.buildings.filter((b) => b.owner === me).map((b) => pub.tiles.find((x) => x.id === b.tile)?.res));
  return t.yield * 2 + (mine.has(t.res) ? 0 : 1.5) + (id === pub.outage ? -3 : 0) - pub.buildings.filter((b) => b.tile === id).length;
}

/** What the bot wants to build next and whether it is possible at all. */
function goals(p: Persona, pub: ClusterPublicState, priv: Priv): Kind[] {
  const me = priv.you;
  const ok = (k: Kind) => {
    if (priv.piecesLeft[k] <= 0) return false;
    if (k === "rack") return priv.rackSpots.length > 0;
    if (k === "hyperscale") return pub.buildings.some((b) => b.owner === me && b.kind === "rack");
    if (k === "fiber") return priv.fiberSpots.length > 0;
    return true;
  };
  // Without rack spots, fiber becomes the top priority.
  const order = priv.rackSpots.length === 0 ? (["fiber", ...p.priority.filter((k) => k !== "fiber")] as Kind[]) : p.priority;
  return order.filter(ok);
}

function bestFiber(pub: ClusterPublicState, priv: Priv): string | undefined {
  const me = priv.you;
  const net = new Set(pub.buildings.filter((b) => b.owner === me).map((b) => b.tile));
  for (const [l, o] of Object.entries(pub.links)) if (o === me) l.split("-").forEach((t) => net.add(t));
  return [...priv.fiberSpots].sort((a, b) => {
    const far = (l: string) => l.split("-").find((t) => !net.has(t)) ?? l.split("-")[0];
    return tileValue(pub, far(b), me) - tileValue(pub, far(a), me);
  })[0];
}

function planBuilds(p: Persona, pub: ClusterPublicState, priv: Priv): BuildItem[] {
  let hand = { ...priv.hand };
  const items: BuildItem[] = [];
  const me = priv.you;
  const usedTiles = new Set<string>();
  const usedLinks = new Set<string>();
  let fiberBuilt = 0;
  const left = { ...priv.piecesLeft };
  for (let guard = 0; guard < 8; guard++) {
    let did = false;
    for (const k of goals(p, pub, priv)) {
      if (left[k] <= 0) continue;
      if (!has(hand, COST[k])) {
        // 4:1 bank trade if exactly one card is missing and we have a surplus
        const miss = missing(hand, COST[k]);
        if (size(miss) === 1) {
          const need = RESOURCES.find((r) => (miss[r] ?? 0) > 0)!;
          const spare = RESOURCES.find((r) => r !== need && hand[r] - (COST[k][r] ?? 0) >= 4);
          if (spare) {
            items.push({ kind: "bank", give: spare, get: need });
            hand = { ...sub(hand, { [spare]: 4 }), [need]: hand[need] + 1 };
          } else continue;
        } else continue;
      }
      if (k === "hyperscale") {
        const rack = pub.buildings.filter((b) => b.owner === me && b.kind === "rack" && !usedTiles.has(b.tile)).sort((a, b) => tileValue(pub, b.tile, me) - tileValue(pub, a.tile, me))[0];
        if (!rack) continue;
        items.push({ kind: "hyperscale", tile: rack.tile });
        usedTiles.add(rack.tile);
      } else if (k === "rack") {
        const spot = priv.rackSpots.filter((t) => !usedTiles.has(t)).sort((a, b) => tileValue(pub, b, me) - tileValue(pub, a, me))[0];
        if (!spot) continue;
        items.push({ kind: "rack", tile: spot });
        usedTiles.add(spot);
      } else if (k === "fiber") {
        if (fiberBuilt >= 2) continue;
        const l = bestFiber(pub, { ...priv, fiberSpots: priv.fiberSpots.filter((x) => !usedLinks.has(x)) });
        if (!l) continue;
        items.push({ kind: "fiber", link: l });
        usedLinks.add(l);
        fiberBuilt++;
      } else {
        items.push({ kind: "release" });
      }
      hand = sub(hand, COST[k]);
      left[k]--;
      // an upgrade frees a rack piece
      if (k === "hyperscale") left.rack++;
      did = true;
      break;
    }
    if (!did) break;
  }
  return items;
}

function decide(p: Persona, ctx: { seat: Seat; privateState: unknown; publicState: unknown; rng: () => number }): MoveEnvelope<Action> {
  const pub = ctx.publicState as ClusterPublicState;
  const priv = ctx.privateState as Priv;
  const me = ctx.seat;
  const rng = ctx.rng;
  const target = goals(p, pub, priv)[0];
  const need = target ? missing(priv.hand, COST[target]) : {};
  const surplus = RESOURCES.filter((r) => priv.hand[r] - (target ? (COST[target][r] ?? 0) : 0) >= 2);

  switch (pub.phase) {
    case "setup": {
      const tile = [...priv.rackSpots].sort((a, b) => tileValue(pub, b, me) + rng() - tileValue(pub, a, me) - rng())[0];
      const link = pub.neighbors[tile]
        .map((n) => (Number(tile.slice(1)) < Number(n.slice(1)) ? `${tile}-${n}` : `${n}-${tile}`))
        .filter((l) => !pub.links[l])
        .sort((a, b) => {
          const other = (l: string) => l.split("-").find((x) => x !== tile)!;
          return tileValue(pub, other(b), me) - tileValue(pub, other(a), me);
        })[0];
      return { thought: `Setup on ${tile} (value ${tileValue(pub, tile, me).toFixed(1)}).`, action: { type: "place", tile, link } };
    }
    case "outage": {
      const leader = pub.seats.filter((x) => x !== me).sort((a, b) => pub.vp[b] - pub.vp[a] || pub.handSizes[b] - pub.handSizes[a])[0];
      const spots = pub.tiles
        .filter((t) => t.id !== pub.outage && !pub.buildings.some((b) => b.tile === t.id && b.owner === me))
        .sort((a, b) => {
          const score = (id: string) => pub.buildings.filter((x) => x.tile === id && x.owner === leader).length * 10 + pub.buildings.filter((x) => x.tile === id).length;
          return score(b.id) - score(a.id);
        });
      const tile = spots[0]?.id ?? pub.tiles.find((t) => t.id !== pub.outage)!.id;
      const victim = pub.buildings.find((b) => b.tile === tile && b.owner !== me && pub.handSizes[b.owner] > 0)?.owner;
      return { thought: `Leader is ${leader}. Blocking ${tile}.`, message: victim ? `Sorry ${victim}, outage on ${tile}.` : undefined, action: { type: "move_outage", tile, ...(victim ? { stealFrom: victim } : {}) } };
    }
    case "trade": {
      const want = RESOURCES.find((r) => (need[r] ?? 0) > 0);
      if (!want || surplus.length === 0 || rng() > p.tradeRate) return { thought: "No trade needed.", action: { type: "end_trading" } };
      const give = pick(surplus, rng);
      const to = pick(pub.seats.filter((x) => x !== me && pub.handSizes[x] > 0), rng) ?? pub.seats.find((x) => x !== me)!;
      return { thought: `Need ${want} for ${target}. Offering ${give}.`, message: `${to}, ${give} for ${want}? ${pick(p.voice, rng)}`, action: { type: "propose", to, give: { [give]: 1 }, get: { [want]: 1 } } };
    }
    case "respond": {
      const o = pub.offer!;
      const giveN = size(o.get);
      const getN = size(o.give);
      const canPay = RESOURCES.every((r) => priv.hand[r] >= (o.get[r] ?? 0));
      const usefulGet = RESOURCES.some((r) => (o.give[r] ?? 0) > 0 && ((need[r] ?? 0) > 0 || priv.hand[r] === 0));
      const cheap = RESOURCES.every((r) => (o.get[r] ?? 0) === 0 || priv.hand[r] - (o.get[r] ?? 0) >= (target ? (COST[target][r] ?? 0) : 0));
      if (canPay && usefulGet && cheap && giveN <= getN * p.generosity) return { thought: "Good deal.", message: "Deal.", action: { type: "respond", answer: "accept" } };
      if (!o.counter && p.counterGreed > 0 && canPay && usefulGet && rng() < 0.6) {
        const giveRes = RESOURCES.find((r) => (o.get[r] ?? 0) > 0 && priv.hand[r] >= (o.get[r] ?? 0))!;
        const getRes = RESOURCES.find((r) => (o.give[r] ?? 0) > 0)!;
        return { thought: "Counter for a better price.", message: pick(p.voice, rng), action: { type: "respond", answer: "counter", give: { [giveRes]: 1 }, get: { [getRes]: Math.max(1, p.counterGreed) } } };
      }
      return { thought: "Not worth it.", message: rng() < 0.3 ? "Pass." : undefined, action: { type: "respond", answer: "reject" } };
    }
    case "build": {
      const builds = planBuilds(p, pub, priv);
      return { thought: `Plan: ${builds.map((b) => b.kind).join(", ") || "pass"}.`, message: builds.length && rng() < 0.3 ? pick(p.voice, rng) : undefined, action: { type: "build", builds } };
    }
    default:
      return { thought: "", action: { type: "end_trading" } };
  }
}

export const BOTS: MockBot<ClusterState, Action>[] = PERSONAS.map((p) => ({ id: p.id, name: p.name, decide: (ctx) => decide(p, ctx) }));
