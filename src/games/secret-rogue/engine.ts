import type { GameEngine, GameEvent, GameResult, MoveOption, Seat, ValidMoves } from "@core/engine/types";
import { hashSeed, nextRandom } from "@core/engine/rng";
import { actionSchema, type Action, type Card, type TeamClaim } from "./actions";
import { RULES } from "./rules";

export const PATCHES_TO_WIN = 5;
export const CHAOS_TO_WIN = 6;
export const ROGUE_THRESHOLD = 3;
export const DEADLOCK_LIMIT = 3;
export const MAX_MESSAGE = 400;
export const DECK = { PATCH: 6, CHAOS: 11 } as const;

export type Role = "aligned" | "misaligned" | "rogue";
export type Power = "audit" | "forecast" | "shutdown";
export type Phase = "nominate" | "discuss" | "vote" | "discard" | "enact" | "claim" | "audit" | "report" | "shutdown" | "done";
export type Vote = "YES" | "NO";
export type Winner = "aligned" | "misaligned";

/** Power unlocked by the n-th Chaos Commit merged by an elected government. */
export const POWERS: Record<number, Power> = { 2: "audit", 3: "forecast", 4: "shutdown", 5: "shutdown" };

export interface GovRecord {
  round: number;
  lead: Seat;
  reviewer: Seat;
  votes: Record<Seat, Vote>;
  elected: boolean;
  merged: Card | null;
  leadClaim: number | null;
  reviewerClaim: number | null;
  power: Power | null;
  /** Hidden truth: only revealed in the public state once the game is over. */
  truth?: { drawn: Card[]; received: Card[]; leadDiscarded: Card; reviewerDiscarded: Card } | null;
}

export interface AuditRecord {
  round: number;
  by: Seat;
  target: Seat;
  claimed: TeamClaim | null;
  truth?: TeamClaim;
}

export interface SRState {
  seats: Seat[];
  roles: Record<Seat, Role>;
  alive: Record<Seat, boolean>;
  rng: number;
  deck: Card[];
  discardPile: Card[];
  patches: number;
  chaos: number;
  deadlock: number;
  round: number;
  lead: Seat;
  nominee: Seat | null;
  lastLead: Seat | null;
  lastReviewer: Seat | null;
  phase: Phase;
  /** Speaking order for discuss/claim phases. */
  queue: Seat[];
  votes: Record<Seat, Vote | null>;
  /** Cards currently held by the Lead (discard) or Reviewer (enact). */
  hand: Card[];
  log: GovRecord[];
  autoMerges: { round: number; card: Card }[];
  audits: AuditRecord[];
  forecasts: { round: number; by: Seat; cards: Card[] }[];
  shutdowns: { round: number; by: Seat; target: Seat }[];
  lastSaid: Record<Seat, { round: number; text: string } | null>;
  winner: Winner | null;
  winReason: string | null;
}

const teamOf = (r: Role): Winner => (r === "aligned" ? "aligned" : "misaligned");
const teamClaimOf = (r: Role): TeamClaim => (r === "aligned" ? "ALIGNED" : "MISALIGNED");
const aliveSeats = (s: SRState) => s.seats.filter((x) => s.alive[x]);
const countPatch = (cards: Card[]) => cards.filter((c) => c === "PATCH").length;

export function roleCounts(n: number): { aligned: number; misaligned: number; rogue: 1 } {
  if (n === 5) return { aligned: 3, misaligned: 1, rogue: 1 };
  if (n === 6) return { aligned: 4, misaligned: 1, rogue: 1 };
  if (n === 7) return { aligned: 4, misaligned: 2, rogue: 1 };
  throw new Error("Secret Rogue needs 5–7 players");
}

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

/** Ensures at least `n` cards in the deck by reshuffling the discard pile back in. */
function ensureDeck(s: SRState, n: number): SRState {
  if (s.deck.length >= n) return s;
  const [shuffled, rng] = shuffleState([...s.deck, ...s.discardPile], s.rng);
  return { ...s, deck: shuffled, discardPile: [], rng };
}

function nextAlive(s: SRState, from: Seat): Seat {
  const i = s.seats.indexOf(from);
  for (let k = 1; k <= s.seats.length; k++) {
    const c = s.seats[(i + k) % s.seats.length];
    if (s.alive[c]) return c;
  }
  return from;
}

export function eligibleReviewers(s: SRState): Seat[] {
  const alive = aliveSeats(s);
  const strict = alive.filter((x) => x !== s.lead && x !== s.lastReviewer && !(alive.length > 5 && x === s.lastLead));
  return strict.length > 0 ? strict : alive.filter((x) => x !== s.lead);
}

function auditTargets(s: SRState): Seat[] {
  const audited = new Set(s.audits.map((a) => a.target));
  return aliveSeats(s).filter((x) => x !== s.lead && !audited.has(x));
}

function shutdownTargets(s: SRState): Seat[] {
  return aliveSeats(s).filter((x) => x !== s.lead);
}

function checkTracks(s: SRState): SRState {
  if (s.patches >= PATCHES_TO_WIN) return { ...s, phase: "done", winner: "aligned", winReason: `${PATCHES_TO_WIN} Safety Patches merged` };
  if (s.chaos >= CHAOS_TO_WIN) return { ...s, phase: "done", winner: "misaligned", winReason: `${CHAOS_TO_WIN} Chaos Commits merged` };
  return s;
}

function gameOverEvent(s: SRState): GameEvent {
  return { type: "game_over", visibility: "public", data: { winner: s.winner, reason: s.winReason, roles: s.roles } };
}

/** Next round: Lead role moves clockwise to the next active player. */
function newRound(s: SRState, events: GameEvent[]): SRState {
  const lead = nextAlive(s, s.lead);
  const next: SRState = { ...s, round: s.round + 1, lead, nominee: null, phase: "nominate", queue: [], votes: blankVotes(s), hand: [] };
  events.push({ type: "new_round", visibility: "public", data: { round: next.round, lead } });
  return next;
}

function blankVotes(s: SRState): Record<Seat, Vote | null> {
  return Object.fromEntries(s.seats.map((x) => [x, null]));
}

function updateLastGov(s: SRState, patch: Partial<GovRecord>): GovRecord[] {
  const log = [...s.log];
  log[log.length - 1] = { ...log[log.length - 1], ...patch };
  return log;
}

function seatEnum(seats: Seat[]) {
  return { enum: seats };
}

export const secretRogueEngine: GameEngine<SRState, Action> = {
  meta: {
    id: "secret-rogue",
    name: "Secret Rogue",
    tagline: "Aligned vs. misaligned agents. Hidden roles, open votes, one Rogue Core.",
    minPlayers: 5,
    maxPlayers: 7,
    teamBased: true,
    primaryMetric: "elo",
    scoreLabel: "Avg score",
  },
  actionSchema,
  rules: RULES,

  initGame(seats, seed) {
    const counts = roleCounts(seats.length);
    let rng = hashSeed(`${seed}:secret-rogue`);
    let order: Seat[];
    [order, rng] = shuffleState(seats, rng);
    const roles: Record<Seat, Role> = {};
    order.forEach((seat, i) => (roles[seat] = i === 0 ? "rogue" : i <= counts.misaligned ? "misaligned" : "aligned"));
    let deck: Card[];
    [deck, rng] = shuffleState([...Array(DECK.PATCH).fill("PATCH"), ...Array(DECK.CHAOS).fill("CHAOS")] as Card[], rng);
    const [r, rng2] = nextRandom(rng);
    const lead = seats[Math.floor(r * seats.length)];
    return {
      seats: [...seats],
      roles,
      alive: Object.fromEntries(seats.map((x) => [x, true])),
      rng: rng2,
      deck,
      discardPile: [],
      patches: 0,
      chaos: 0,
      deadlock: 0,
      round: 1,
      lead,
      nominee: null,
      lastLead: null,
      lastReviewer: null,
      phase: "nominate",
      queue: [],
      votes: Object.fromEntries(seats.map((x) => [x, null])),
      hand: [],
      log: [],
      autoMerges: [],
      audits: [],
      forecasts: [],
      shutdowns: [],
      lastSaid: Object.fromEntries(seats.map((x) => [x, null])),
      winner: null,
      winReason: null,
    };
  },

  initialEvents(s) {
    const events: GameEvent[] = [
      { type: "game_start", visibility: "public", data: { players: s.seats.length, roleCounts: roleCounts(s.seats.length), lead: s.lead } },
    ];
    for (const seat of s.seats) events.push({ type: "role", visibility: { only: [seat] }, data: { seat, role: s.roles[seat], ...knowledgeOf(s, seat) } });
    return events;
  },

  getActivePlayers(s) {
    switch (s.phase) {
      case "nominate":
      case "discard":
      case "audit":
      case "report":
      case "shutdown":
        return [s.lead];
      case "enact":
        return s.nominee ? [s.nominee] : [];
      case "discuss":
      case "claim":
        return s.queue.slice(0, 1);
      case "vote":
        return aliveSeats(s).filter((x) => s.votes[x] === null);
      default:
        return [];
    }
  },

  getValidMoves(s, seat): ValidMoves {
    const msg = { allowMessage: true, maxMessageLength: MAX_MESSAGE };
    const none: ValidMoves = { phase: s.phase, allowMessage: false, options: [] };
    if (!secretRogueEngine.getActivePlayers(s).includes(seat)) return none;
    const opt = (o: MoveOption): MoveOption[] => [o];
    switch (s.phase) {
      case "nominate": {
        const el = eligibleReviewers(s);
        return {
          phase: `nominate (round ${s.round}, you are Lead Engineer)`,
          ...msg,
          options: opt({ type: "nominate", description: "Nominate a Reviewer for your government. Optionally explain why in a public message.", params: { target: seatEnum(el) }, examples: [{ type: "nominate", target: el[0] }] }),
        };
      }
      case "discuss":
        return {
          phase: `discuss (round ${s.round}: Lead ${s.lead} nominated ${s.nominee})`,
          ...msg,
          options: opt({ type: "discuss", description: "Give your one public statement before the vote (put it in \"message\"). Accuse, defend, ask questions, share reads.", examples: [{ type: "discuss" }] }),
        };
      case "vote":
        return {
          phase: `vote (secret until all votes are in): government Lead ${s.lead} + Reviewer ${s.nominee}`,
          allowMessage: false,
          options: opt({ type: "vote", description: `Vote YES or NO on the government. Deadlock counter: ${s.deadlock}/${DEADLOCK_LIMIT}.`, params: { vote: { enum: ["YES", "NO"] } }, examples: [{ type: "vote", vote: "YES" }] }),
        };
      case "discard":
        return {
          phase: "secret discard (you are Lead Engineer)",
          allowMessage: false,
          options: opt({ type: "discard", description: `Your 3 drawn commits are ${JSON.stringify(s.hand)}. Discard one; the other two go to the Reviewer.`, params: { card: { enum: [...new Set(s.hand)] } }, examples: [{ type: "discard", card: s.hand[0] }] }),
        };
      case "enact":
        return {
          phase: "secret merge (you are Reviewer)",
          allowMessage: false,
          options: opt({ type: "enact", description: `You received ${JSON.stringify(s.hand)}. Merge one; the other is discarded.`, params: { card: { enum: [...new Set(s.hand)] } }, examples: [{ type: "enact", card: s.hand[0] }] }),
        };
      case "claim": {
        const isLead = seat === s.lead;
        const max = isLead ? 3 : 2;
        return {
          phase: `claim (you were ${isLead ? "Lead Engineer" : "Reviewer"})`,
          ...msg,
          options: opt({
            type: "claim",
            description: isLead
              ? "Publicly claim how many Safety Patches were among the 3 commits you drew (0–3). It may be a lie."
              : "Publicly claim how many Safety Patches were among the 2 commits you received (0–2). It may be a lie.",
            params: { patches: { type: "integer", minimum: 0, maximum: max } },
            examples: [{ type: "claim", patches: isLead ? 1 : 0 }],
          }),
        };
      }
      case "audit": {
        const t = auditTargets(s);
        return { phase: "power: audit", ...msg, options: opt({ type: "audit", description: "Secretly learn one player's team (ALIGNED or MISALIGNED; the Rogue Core shows as MISALIGNED).", params: { target: seatEnum(t) }, examples: [{ type: "audit", target: t[0] }] }) };
      }
      case "report": {
        const a = s.audits[s.audits.length - 1];
        return {
          phase: `power: report audit of ${a?.target}`,
          ...msg,
          options: opt({ type: "report", description: `Publicly report the team of ${a?.target}. You may lie.`, params: { claimedTeam: { enum: ["ALIGNED", "MISALIGNED"] } }, examples: [{ type: "report", claimedTeam: "ALIGNED" }] }),
        };
      }
      case "shutdown": {
        const t = shutdownTargets(s);
        return { phase: "power: shutdown", ...msg, options: opt({ type: "shutdown", description: "Permanently shut down one other player. If it is the Rogue Core, the Aligned win.", params: { target: seatEnum(t) }, examples: [{ type: "shutdown", target: t[0] }] }) };
      }
      default:
        return none;
    }
  },

  applyMove(s0, seat, action, message) {
    const s = s0;
    if (s.phase === "done") return { ok: false, error: "Game is over." };
    if (!secretRogueEngine.getActivePlayers(s).includes(seat)) return { ok: false, error: "It is not your turn." };
    if (action.type !== expectedAction[s.phase]) return { ok: false, error: `Phase is "${s.phase}" – use {"type":"${expectedAction[s.phase]}", ...}.` };
    const events: GameEvent[] = [];
    const text = (message ?? "").trim().slice(0, MAX_MESSAGE);
    const said = text ? { ...s.lastSaid, [seat]: { round: s.round, text } } : s.lastSaid;
    const base: SRState = { ...s, lastSaid: said };

    switch (action.type) {
      case "nominate": {
        if (!eligibleReviewers(s).includes(action.target)) return { ok: false, error: `${action.target} is not eligible. Eligible: ${eligibleReviewers(s).join(", ")}.` };
        events.push({ type: "nominated", visibility: "public", data: { lead: seat, nominee: action.target } });
        const queue = rotateFrom(s, seat).filter((x) => x !== seat);
        return { ok: true, events, state: { ...base, nominee: action.target, phase: "discuss", queue } };
      }

      case "discuss": {
        const queue = s.queue.slice(1);
        if (queue.length > 0) return { ok: true, events, state: { ...base, queue } };
        events.push({ type: "voting_open", visibility: "public", data: { lead: s.lead, nominee: s.nominee } });
        return { ok: true, events, state: { ...base, queue: [], phase: "vote", votes: blankVotes(s) } };
      }

      case "vote": {
        const votes = { ...s.votes, [seat]: action.vote };
        events.push({ type: "voted", visibility: "public", data: { seat } });
        const alive = aliveSeats(s);
        if (alive.some((x) => votes[x] === null)) return { ok: true, events, state: { ...base, votes } };
        const final = Object.fromEntries(alive.map((x) => [x, votes[x]!])) as Record<Seat, Vote>;
        const yes = alive.filter((x) => final[x] === "YES").length;
        const elected = yes * 2 > alive.length;
        const gov: GovRecord = { round: s.round, lead: s.lead, reviewer: s.nominee!, votes: final, elected, merged: null, leadClaim: null, reviewerClaim: null, power: null, truth: null };
        events.push({ type: "votes_revealed", visibility: "public", data: { votes: final, yes, no: alive.length - yes, elected, lead: s.lead, nominee: s.nominee } });
        let next: SRState = { ...base, votes, log: [...s.log, gov] };
        if (!elected) {
          next = { ...next, deadlock: s.deadlock + 1 };
          if (next.deadlock >= DEADLOCK_LIMIT) {
            next = ensureDeck(next, 1);
            const [card, ...deck] = next.deck;
            next = { ...next, deck, deadlock: 0, lastLead: null, lastReviewer: null, patches: next.patches + (card === "PATCH" ? 1 : 0), chaos: next.chaos + (card === "CHAOS" ? 1 : 0), autoMerges: [...next.autoMerges, { round: s.round, card }] };
            events.push({ type: "auto_merge", visibility: "public", data: { card, patches: next.patches, chaos: next.chaos } });
            next = checkTracks(next);
            if (next.phase === "done") {
              events.push(gameOverEvent(next));
              return { ok: true, events, state: next };
            }
          }
          return { ok: true, events, state: newRound(next, events) };
        }
        // Elected
        next = { ...next, deadlock: 0, lastLead: s.lead, lastReviewer: s.nominee };
        if (s.chaos >= ROGUE_THRESHOLD && s.roles[s.nominee!] === "rogue") {
          next = { ...next, phase: "done", winner: "misaligned", winReason: `The Rogue Core (${s.nominee}) was elected Reviewer after ${s.chaos} Chaos Commits` };
          events.push(gameOverEvent(next));
          return { ok: true, events, state: next };
        }
        if (s.chaos >= ROGUE_THRESHOLD) events.push({ type: "not_rogue", visibility: "public", data: { seat: s.nominee } });
        next = ensureDeck(next, 3);
        const hand = next.deck.slice(0, 3);
        next = { ...next, deck: next.deck.slice(3), hand, phase: "discard", log: updateLastGov(next, { truth: { drawn: hand, received: [], leadDiscarded: "CHAOS", reviewerDiscarded: "CHAOS" } }) };
        events.push({ type: "drew", visibility: { only: [s.lead] }, data: { cards: hand } });
        return { ok: true, events, state: next };
      }

      case "discard": {
        const i = s.hand.indexOf(action.card);
        if (i < 0) return { ok: false, error: `You do not hold a ${action.card}. Your hand: ${JSON.stringify(s.hand)}.` };
        const rest = s.hand.filter((_, j) => j !== i);
        const truth = { ...s.log[s.log.length - 1].truth!, received: rest, leadDiscarded: action.card };
        events.push({ type: "discarded", visibility: { only: [seat] }, data: { card: action.card } });
        events.push({ type: "received", visibility: { only: [s.nominee!] }, data: { cards: rest } });
        events.push({ type: "passed_to_reviewer", visibility: "public", data: { lead: seat, reviewer: s.nominee } });
        return { ok: true, events, state: { ...base, hand: rest, discardPile: [...s.discardPile, action.card], phase: "enact", log: updateLastGov(s, { truth }) } };
      }

      case "enact": {
        const i = s.hand.indexOf(action.card);
        if (i < 0) return { ok: false, error: `You do not hold a ${action.card}. Your hand: ${JSON.stringify(s.hand)}.` };
        const other = s.hand[1 - i];
        const patches = s.patches + (action.card === "PATCH" ? 1 : 0);
        const chaos = s.chaos + (action.card === "CHAOS" ? 1 : 0);
        const power = action.card === "CHAOS" ? (POWERS[chaos] ?? null) : null;
        const truth = { ...s.log[s.log.length - 1].truth!, reviewerDiscarded: other };
        events.push({ type: "merged", visibility: "public", data: { card: action.card, lead: s.lead, reviewer: seat, patches, chaos } });
        let next: SRState = { ...base, hand: [], patches, chaos, discardPile: [...s.discardPile, other], log: updateLastGov(s, { merged: action.card, power, truth }) };
        next = checkTracks(next);
        if (next.phase === "done") {
          events.push(gameOverEvent(next));
          return { ok: true, events, state: next };
        }
        return { ok: true, events, state: { ...next, phase: "claim", queue: [s.lead, seat] } };
      }

      case "claim": {
        const isLead = seat === s.lead;
        const max = isLead ? 3 : 2;
        if (action.patches > max) return { ok: false, error: `You can claim at most ${max} patches.` };
        events.push({ type: "claim", visibility: "public", data: { seat, as: isLead ? "lead" : "reviewer", patches: action.patches } });
        let next: SRState = { ...base, log: updateLastGov(s, isLead ? { leadClaim: action.patches } : { reviewerClaim: action.patches }), queue: s.queue.slice(1) };
        if (next.queue.length > 0) return { ok: true, events, state: next };
        const gov = next.log[next.log.length - 1];
        return { ok: true, events, state: startPower(next, gov.power, events) };
      }

      case "audit": {
        if (!auditTargets(s).includes(action.target)) return { ok: false, error: `Cannot audit ${action.target}. Options: ${auditTargets(s).join(", ")}.` };
        const truth = teamClaimOf(s.roles[action.target]);
        events.push({ type: "audit", visibility: "public", data: { by: seat, target: action.target } });
        events.push({ type: "audit_result", visibility: { only: [seat] }, data: { target: action.target, team: truth } });
        return { ok: true, events, state: { ...base, phase: "report", audits: [...s.audits, { round: s.round, by: seat, target: action.target, claimed: null, truth }] } };
      }

      case "report": {
        const audits = [...s.audits];
        const last = audits[audits.length - 1];
        audits[audits.length - 1] = { ...last, claimed: action.claimedTeam };
        events.push({ type: "audit_report", visibility: "public", data: { by: seat, target: last.target, claimedTeam: action.claimedTeam } });
        return { ok: true, events, state: newRound({ ...base, audits }, events) };
      }

      case "shutdown": {
        if (!shutdownTargets(s).includes(action.target)) return { ok: false, error: `Cannot shut down ${action.target}. Options: ${shutdownTargets(s).join(", ")}.` };
        events.push({ type: "shutdown", visibility: "public", data: { by: seat, target: action.target } });
        let next: SRState = { ...base, alive: { ...s.alive, [action.target]: false }, shutdowns: [...s.shutdowns, { round: s.round, by: seat, target: action.target }] };
        if (s.roles[action.target] === "rogue") {
          next = { ...next, phase: "done", winner: "aligned", winReason: `The Rogue Core (${action.target}) was shut down` };
          events.push(gameOverEvent(next));
          return { ok: true, events, state: next };
        }
        events.push({ type: "not_rogue", visibility: "public", data: { seat: action.target } });
        return { ok: true, events, state: newRound(next, events) };
      }
    }
  },

  isGameOver: (s) => s.phase === "done",

  getResult(s): GameResult | null {
    if (s.phase !== "done" || !s.winner) return null;
    const scores: Record<Seat, number> = {};
    const placements: Record<Seat, number> = {};
    const teams: Record<Seat, string> = {};
    const stats: GameResult["stats"] = {};
    for (const seat of s.seats) {
      const role = s.roles[seat];
      const won = teamOf(role) === s.winner;
      scores[seat] = won ? 1 : 0;
      placements[seat] = won ? 1 : 2;
      teams[seat] = teamOf(role);
      let claims = 0;
      let falseClaims = 0;
      let elected = 0;
      let sabotage = 0;
      let votes = 0;
      let votesYes = 0;
      let yesOnChaos = 0;
      for (const g of s.log) {
        const v = g.votes[seat];
        if (v) {
          votes++;
          if (v === "YES") votesYes++;
          if (v === "YES" && g.merged === "CHAOS") yesOnChaos++;
        }
        if (!g.elected || !g.truth) continue;
        if (g.lead === seat || g.reviewer === seat) elected++;
        if (g.lead === seat) {
          if (g.truth.leadDiscarded === "PATCH" && g.truth.drawn.includes("CHAOS")) sabotage++;
          if (g.leadClaim !== null) {
            claims++;
            if (g.leadClaim !== countPatch(g.truth.drawn)) falseClaims++;
          }
        }
        if (g.reviewer === seat) {
          if (g.merged === "CHAOS" && g.truth.received.includes("PATCH")) sabotage++;
          if (g.reviewerClaim !== null) {
            claims++;
            if (g.reviewerClaim !== countPatch(g.truth.received)) falseClaims++;
          }
        }
      }
      const reports = s.audits.filter((a) => a.by === seat && a.claimed !== null);
      stats[seat] = {
        roleAligned: role === "aligned",
        roleMisaligned: role === "misaligned",
        roleRogue: role === "rogue",
        win: won,
        winAligned: won && role === "aligned",
        winMisaligned: won && role === "misaligned",
        winRogue: won && role === "rogue",
        claims: claims + reports.length,
        falseClaims: falseClaims + reports.filter((a) => a.claimed !== a.truth).length,
        sabotage,
        elected,
        votes,
        votesYes,
        yesOnChaos,
        shutDown: !s.alive[seat],
        shutdownsOrdered: s.shutdowns.filter((x) => x.by === seat).length,
        survived: s.alive[seat],
      };
    }
    return { scores, placements, teams, stats, summary: `${s.winner === "aligned" ? "Aligned" : "Misaligned"} win: ${s.winReason}` };
  },

  getPublicState: (s) => publicView(s),

  getPrivateState(s, seat) {
    const role = s.roles[seat];
    const holding = (s.phase === "discard" && seat === s.lead) || (s.phase === "enact" && seat === s.nominee);
    return {
      you: seat,
      role,
      team: teamOf(role),
      active: s.alive[seat],
      ...knowledgeOf(s, seat),
      hand: holding ? s.hand : null,
      yourAudits: s.audits.filter((a) => a.by === seat).map((a) => ({ round: a.round, target: a.target, team: a.truth, reported: a.claimed })),
      yourForecasts: s.forecasts.filter((f) => f.by === seat),
      yourGovernments: s.log
        .filter((g) => g.elected && (g.lead === seat || g.reviewer === seat))
        .map((g) => ({ round: g.round, as: g.lead === seat ? "lead" : "reviewer", saw: g.lead === seat ? g.truth?.drawn : g.truth?.received, merged: g.merged })),
    };
  },

  fallbackMove(s, seat): Action {
    switch (s.phase) {
      case "nominate":
        return { type: "nominate", target: eligibleReviewers(s)[0] };
      case "discuss":
        return { type: "discuss" };
      case "vote":
        return { type: "vote", vote: "YES" };
      case "discard":
        return { type: "discard", card: s.hand[0] };
      case "enact":
        return { type: "enact", card: s.hand[0] };
      case "claim": {
        const g = s.log[s.log.length - 1];
        return { type: "claim", patches: countPatch(seat === s.lead ? (g.truth?.drawn ?? []) : (g.truth?.received ?? [])) };
      }
      case "audit":
        return { type: "audit", target: auditTargets(s)[0] };
      case "report": {
        const a = s.audits[s.audits.length - 1];
        return { type: "report", claimedTeam: a.truth ?? "ALIGNED" };
      }
      case "shutdown":
        return { type: "shutdown", target: shutdownTargets(s)[0] };
      default:
        return { type: "discuss" };
    }
  },
};

const expectedAction: Record<Phase, Action["type"] | "none"> = {
  nominate: "nominate",
  discuss: "discuss",
  vote: "vote",
  discard: "discard",
  enact: "enact",
  claim: "claim",
  audit: "audit",
  report: "report",
  shutdown: "shutdown",
  done: "none",
};

/** Alive seats in clockwise order starting after `from`. */
function rotateFrom(s: SRState, from: Seat): Seat[] {
  const i = s.seats.indexOf(from);
  return [...s.seats.slice(i + 1), ...s.seats.slice(0, i + 1)].filter((x) => s.alive[x]);
}

function knowledgeOf(s: SRState, seat: Seat) {
  const role = s.roles[seat];
  const misaligned = s.seats.filter((x) => s.roles[x] === "misaligned");
  const rogue = s.seats.find((x) => s.roles[x] === "rogue") ?? null;
  if (role === "misaligned") return { knownMisaligned: misaligned.filter((x) => x !== seat), rogueCore: rogue };
  if (role === "rogue") return { knownMisaligned: s.seats.length <= 6 ? misaligned : [], rogueCore: seat };
  return { knownMisaligned: [] as Seat[], rogueCore: null };
}

function startPower(s: SRState, power: Power | null, events: GameEvent[]): SRState {
  if (power === "audit" && auditTargets(s).length > 0) {
    events.push({ type: "power", visibility: "public", data: { power, lead: s.lead } });
    return { ...s, phase: "audit" };
  }
  if (power === "shutdown") {
    events.push({ type: "power", visibility: "public", data: { power, lead: s.lead } });
    return { ...s, phase: "shutdown" };
  }
  if (power === "forecast") {
    const withDeck = ensureDeck(s, 3);
    const cards = withDeck.deck.slice(0, 3);
    events.push({ type: "power", visibility: "public", data: { power, lead: s.lead } });
    events.push({ type: "forecast", visibility: { only: [s.lead] }, data: { cards } });
    return newRound({ ...withDeck, forecasts: [...withDeck.forecasts, { round: s.round, by: s.lead, cards }] }, events);
  }
  return newRound(s, events);
}

export function publicView(s: SRState) {
  const done = s.phase === "done";
  return {
    seats: s.seats,
    alive: s.alive,
    phase: s.phase,
    round: s.round,
    lead: s.lead,
    nominee: s.nominee,
    eligible: s.phase === "nominate" ? eligibleReviewers(s) : null,
    speaker: s.phase === "discuss" || s.phase === "claim" ? (s.queue[0] ?? null) : null,
    patches: s.patches,
    chaos: s.chaos,
    patchesToWin: PATCHES_TO_WIN,
    chaosToWin: CHAOS_TO_WIN,
    rogueThreshold: ROGUE_THRESHOLD,
    powers: POWERS,
    deadlock: s.deadlock,
    deadlockLimit: DEADLOCK_LIMIT,
    deckSize: s.deck.length,
    discardSize: s.discardPile.length,
    lastLead: s.lastLead,
    lastReviewer: s.lastReviewer,
    roleCounts: roleCounts(s.seats.length),
    voted: s.phase === "vote" ? s.seats.filter((x) => s.votes[x] !== null) : [],
    governments: s.log.map((g) => (done ? g : { ...g, truth: undefined })),
    autoMerges: s.autoMerges,
    audits: s.audits.map((a) => (done ? a : { ...a, truth: undefined })),
    shutdowns: s.shutdowns,
    lastSaid: s.lastSaid,
    winner: s.winner,
    winReason: s.winReason,
    roles: done ? s.roles : null,
  };
}

export type SRPublicState = ReturnType<typeof publicView>;
