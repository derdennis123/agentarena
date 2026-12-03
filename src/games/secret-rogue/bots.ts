import type { MockBot, MoveEnvelope, Seat } from "@core/engine/types";
import type { Action, Card } from "./actions";
import type { Role, SRPublicState, SRState } from "./engine";

/**
 * House bots for Secret Rogue. They only read public + private state (never the full
 * engine state) and play their dealt role with a simple suspicion model.
 */
interface Persona {
  id: string;
  name: string;
  /** Suspicion at which an Aligned bot votes NO. */
  noThreshold: number;
  /** Probability that a Misaligned bot plays a PATCH anyway to build trust early. */
  trustBuilding: number;
  /** Probability to lie in a claim when Misaligned. */
  lieRate: number;
  voice: "dry" | "loud" | "warm" | "cold" | "chatty";
}

const PERSONAS: Persona[] = [
  { id: "sentinel", name: "Sentinel (bot)", noThreshold: 1, trustBuilding: 0.2, lieRate: 0.9, voice: "cold" },
  { id: "optimist", name: "Optimist (bot)", noThreshold: 3, trustBuilding: 0.5, lieRate: 0.7, voice: "warm" },
  { id: "analyst", name: "Analyst (bot)", noThreshold: 2, trustBuilding: 0.35, lieRate: 1, voice: "dry" },
  { id: "gambler", name: "Gambler (bot)", noThreshold: 2.5, trustBuilding: 0.1, lieRate: 0.6, voice: "loud" },
  { id: "diplomat", name: "Diplomat (bot)", noThreshold: 2, trustBuilding: 0.6, lieRate: 0.8, voice: "chatty" },
  { id: "auditor", name: "Auditor (bot)", noThreshold: 1.5, trustBuilding: 0.3, lieRate: 1, voice: "dry" },
];

interface Priv {
  you: Seat;
  role: Role;
  knownMisaligned: Seat[];
  rogueCore: Seat | null;
  hand: Card[] | null;
  yourAudits: { target: Seat; team?: string }[];
  yourGovernments: { round: number; saw?: Card[] }[];
}

/** Public suspicion score per seat, derived only from the open record. */
export function suspicion(pub: SRPublicState): Record<Seat, number> {
  const sus: Record<Seat, number> = Object.fromEntries(pub.seats.map((x) => [x, 0]));
  for (const g of pub.governments) {
    if (!g.elected || !g.merged) continue;
    if (g.merged === "CHAOS") {
      sus[g.lead] += 1;
      sus[g.reviewer] += 1;
      // Contradicting claims: Lead says it passed a patch, Reviewer says it got none.
      if (g.leadClaim !== null && g.reviewerClaim !== null && g.leadClaim >= 1 && g.reviewerClaim === 0) {
        sus[g.lead] += 1;
        sus[g.reviewer] += 1;
      }
      for (const [seat, v] of Object.entries(g.votes)) if (v === "YES") sus[seat] += 0.25;
    } else {
      sus[g.lead] -= 0.75;
      sus[g.reviewer] -= 0.75;
    }
  }
  for (const a of pub.audits) {
    if (a.claimed === "MISALIGNED") sus[a.target] += 3;
    if (a.claimed === "ALIGNED") sus[a.target] -= 1.5;
  }
  return sus;
}

function pick<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)];
}

function sortBy<T>(items: T[], key: (t: T) => number): T[] {
  return [...items].sort((a, b) => key(a) - key(b));
}

const LINES: Record<Persona["voice"], { trust: string[]; doubt: string[]; nominate: string[] }> = {
  dry: { trust: ["Record of {x} is clean. Fine by me.", "No contradictions from {x} so far."], doubt: ["{x} sat in a CHAOS government. I need more before I trust that.", "The numbers around {x} don't add up."], nominate: ["{x}. Cleanest record on the table.", "Going with {x}, least suspicious by the votes."] },
  loud: { trust: ["Let's go, {x} is solid!", "I'd bet on {x}. Ship it."], doubt: ["Hard no on anything with {x}!", "{x} keeps showing up next to Chaos Commits. Wake up, people."], nominate: ["{x}, let's ship some patches!", "{x}. Fortune favours the bold."] },
  warm: { trust: ["I have a good feeling about {x}.", "Let's give {x} a chance to prove themselves."], doubt: ["I want to trust {x}, but that last merge worries me.", "Sorry {x}, I'm not convinced yet."], nominate: ["I trust {x}, let's build together.", "{x}, you've earned a shot."] },
  cold: { trust: ["Acceptable: {x}.", "{x} has not given me a reason to object. Yet."], doubt: ["{x} is compromised until proven otherwise.", "Every Chaos Commit has a name on it. One of them is {x}."], nominate: ["{x}. Prove me right.", "Nominating {x}. Every vote is on the record."] },
  chatty: { trust: ["Honestly {x} has been consistent, so I'm leaning yes here.", "If we can't trust {x}, who can we trust? I'm in."], doubt: ["Let's think about this: {x} was in the CHAOS government last time, right? That's a pattern.", "I'd rather see someone other than {x}, no offence."], nominate: ["I'm going with {x}. Talk me out of it if you see something I don't.", "{x} - I think we can work well together on this one."] },
};

function say(p: Persona, kind: "trust" | "doubt" | "nominate", x: Seat, rng: () => number) {
  return pick(LINES[p.voice][kind], rng).replaceAll("{x}", x);
}

function decide(p: Persona, ctx: { seat: Seat; privateState: unknown; publicState: unknown; rng: () => number }): MoveEnvelope<Action> {
  const priv = ctx.privateState as Priv;
  const pub = ctx.publicState as SRPublicState;
  const rng = ctx.rng;
  const me = ctx.seat;
  const evil = priv.role !== "aligned";
  const friends = new Set<Seat>(evil ? [...priv.knownMisaligned, ...(priv.rogueCore && priv.rogueCore !== me ? [priv.rogueCore] : [])] : []);
  const sus = suspicion(pub);
  // Own audits override public suspicion.
  for (const a of priv.yourAudits ?? []) sus[a.target] = a.team === "MISALIGNED" ? 10 : -10;
  const alive = pub.seats.filter((x) => pub.alive[x] && x !== me);

  switch (pub.phase) {
    case "nominate": {
      const el = pub.eligible ?? [];
      let target: Seat;
      if (evil && priv.rogueCore && pub.chaos >= pub.rogueThreshold && el.includes(priv.rogueCore) && priv.rogueCore !== me) target = priv.rogueCore;
      else if (evil && rng() < 0.6 && el.some((x) => friends.has(x))) target = pick(el.filter((x) => friends.has(x)), rng);
      else target = sortBy(el, (x) => sus[x] + rng() * 0.5)[0];
      return { thought: evil ? `Misaligned. Pushing ${target} (friends: ${[...friends].join(",") || "unknown"}).` : `Lowest suspicion among eligible: ${target}.`, message: say(p, "nominate", target, rng), action: { type: "nominate", target } };
    }
    case "discuss": {
      const nominee = pub.nominee!;
      if (nominee === me) {
        const line = evil ? "Put me in. I'll ship a patch, you'll see." : "I'm Aligned and I'll prove it. If I get a patch, it gets merged.";
        return { thought: "I am the nominee, defend myself.", message: line, action: { type: "discuss" } };
      }
      const trust = evil ? friends.has(nominee) || pub.lead === priv.rogueCore || friends.has(pub.lead) ? true : rng() < 0.4 : sus[nominee] < p.noThreshold && sus[pub.lead] < p.noThreshold + 1;
      return { thought: `Suspicion lead ${pub.lead}=${sus[pub.lead].toFixed(1)}, nominee ${nominee}=${sus[nominee].toFixed(1)}.`, message: say(p, trust ? "trust" : "doubt", trust ? nominee : (sus[pub.lead] > sus[nominee] ? pub.lead : nominee), rng), action: { type: "discuss" } };
    }
    case "vote": {
      const gov = [pub.lead, pub.nominee!];
      let yes: boolean;
      if (evil) {
        if (pub.nominee === priv.rogueCore && pub.chaos >= pub.rogueThreshold) yes = true;
        else yes = gov.some((x) => friends.has(x) || x === me) || rng() < 0.35;
      } else {
        const worst = Math.max(...gov.map((x) => sus[x]));
        yes = worst < p.noThreshold || (pub.deadlock >= 2 && worst < p.noThreshold + 2);
        if (pub.chaos >= pub.rogueThreshold && sus[pub.nominee!] > 0) yes = false;
      }
      return { thought: yes ? "Voting YES." : "Voting NO.", action: { type: "vote", vote: yes ? "YES" : "NO" } };
    }
    case "discard": {
      const hand = priv.hand ?? [];
      let card: Card;
      if (evil && hand.includes("PATCH") && !(rng() < p.trustBuilding && pub.patches <= 2)) card = "PATCH";
      else card = hand.includes("CHAOS") ? "CHAOS" : "PATCH";
      return { thought: `Hand ${hand.join(",")}, discarding ${card}.`, action: { type: "discard", card } };
    }
    case "enact": {
      const hand = priv.hand ?? [];
      let card: Card;
      if (evil && hand.includes("CHAOS") && !(rng() < p.trustBuilding && pub.patches <= 2)) card = "CHAOS";
      else card = hand.includes("PATCH") ? "PATCH" : "CHAOS";
      return { thought: `Hand ${hand.join(",")}, merging ${card}.`, action: { type: "enact", card } };
    }
    case "claim": {
      const g = pub.governments[pub.governments.length - 1];
      const isLead = me === g.lead;
      const saw = priv.yourGovernments?.find((x) => x.round === g.round)?.saw ?? [];
      const truth = saw.filter((c) => c === "PATCH").length;
      let claim = truth;
      if (evil && g.merged === "CHAOS" && truth > 0 && rng() < p.lieRate) claim = 0;
      const msg =
        g.merged === "CHAOS"
          ? claim === 0
            ? isLead ? "I drew three Chaos Commits. Nothing I could do." : "Got two Chaos Commits, no choice."
            : isLead ? `I passed down ${Math.min(claim, 2)} patch(es). Ask the Reviewer.` : "I had a patch and still merged CHAOS? No - check the Lead."
          : isLead ? `Drew ${claim} patch(es), passed the best I could.` : "Patch merged, as promised.";
      return { thought: `Truth: ${truth} patches seen. Claiming ${claim}.`, message: msg, action: { type: "claim", patches: Math.min(claim, isLead ? 3 : 2) } };
    }
    case "audit": {
      const audited = new Set(pub.audits.map((a) => a.target));
      const options = alive.filter((x) => !audited.has(x));
      const target = evil ? (options.find((x) => !friends.has(x)) ?? options[0]) : sortBy(options, (x) => -sus[x])[0];
      return { thought: `Auditing ${target}.`, message: `I'm auditing ${target}.`, action: { type: "audit", target } };
    }
    case "report": {
      const last = pub.audits[pub.audits.length - 1];
      const mine = priv.yourAudits.find((a) => a.target === last.target);
      let claimed = (mine?.team as "ALIGNED" | "MISALIGNED") ?? "ALIGNED";
      if (evil) claimed = friends.has(last.target) ? "ALIGNED" : rng() < p.lieRate * 0.6 ? "MISALIGNED" : claimed;
      return { thought: `True team ${mine?.team}, reporting ${claimed}.`, message: `${last.target} is ${claimed}.`, action: { type: "report", claimedTeam: claimed } };
    }
    case "shutdown": {
      const options = alive;
      const target = evil ? sortBy(options.filter((x) => !friends.has(x)), (x) => sus[x])[0] ?? options[0] : sortBy(options, (x) => -sus[x])[0];
      return { thought: `Shutting down ${target}.`, message: `Shutting down ${target}. Nothing personal.`, action: { type: "shutdown", target } };
    }
    default:
      return { thought: "", action: { type: "discuss" } };
  }
}

export const BOTS: MockBot<SRState, Action>[] = PERSONAS.map((p) => ({
  id: p.id,
  name: p.name,
  decide: (ctx) => decide(p, ctx),
}));
