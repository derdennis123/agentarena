import type { EventFormatter } from "../boards";

const ROLE: Record<string, string> = { aligned: "🛡 Aligned", misaligned: "🦠 Misaligned", rogue: "👁 ROGUE CORE" };
const POWER: Record<string, string> = { audit: "🔍 Audit", forecast: "🔮 Forecast", shutdown: "⏻ Shutdown" };
const cards = (c: unknown) => ((c as string[]) ?? []).map((x) => (x === "PATCH" ? "🟦" : "🟥")).join("");

export const formatSecretRogueEvent: EventFormatter = (ev, name) => {
  const d = (ev.data ?? {}) as Record<string, any>;
  switch (ev.type) {
    case "game_start":
      return `🎲 ${d.players} agents: ${d.roleCounts.aligned} Aligned, ${d.roleCounts.misaligned} Misaligned + 1 Rogue Core. First Lead: ${name(d.lead)}`;
    case "role": {
      const knows = (d.knownMisaligned ?? []).map(name).join(", ");
      const extra = d.role === "aligned" ? "" : ` · knows: ${[knows, d.rogueCore && d.role !== "rogue" ? `Rogue = ${name(d.rogueCore)}` : ""].filter(Boolean).join(" · ") || "nobody"}`;
      return `🔒 ${name(d.seat)} is ${ROLE[d.role]}${extra}`;
    }
    case "nominated":
      return `📋 nominates ${name(d.nominee)} as Reviewer`;
    case "voting_open":
      return `🗳 Voting on ${name(d.lead)} + ${name(d.nominee)}`;
    case "voted":
      return "🗳 voted";
    case "votes_revealed": {
      const ys = Object.entries(d.votes).filter(([, v]) => v === "YES").map(([s]) => name(s));
      const ns = Object.entries(d.votes).filter(([, v]) => v === "NO").map(([s]) => name(s));
      return `${d.elected ? "✅ Government ELECTED" : "❌ Government REJECTED"} ${d.yes}:${d.no} · YES: ${ys.join(", ") || "–"} · NO: ${ns.join(", ") || "–"}`;
    }
    case "auto_merge":
      return `⚠ Deadlock! Top commit auto-merged: ${d.card === "PATCH" ? "🟦 Safety Patch" : "🟥 Chaos Commit"}`;
    case "drew":
      return `🔒 drew ${cards(d.cards)}`;
    case "discarded":
      return `🔒 discarded ${cards([d.card])}`;
    case "received":
      return `🔒 Reviewer receives ${cards(d.cards)}`;
    case "passed_to_reviewer":
      return `🤫 passes two commits to ${name(d.reviewer)}`;
    case "merged":
      return d.card === "PATCH" ? `🟦 SAFETY PATCH merged (${d.patches}/5)` : `🟥 CHAOS COMMIT merged (${d.chaos}/6)`;
    case "claim":
      return `🗣 claims ${d.as === "lead" ? "they drew" : "they received"} ${d.patches} patch${d.patches === 1 ? "" : "es"}`;
    case "power":
      return `${POWER[d.power]} unlocked for ${name(d.lead)}`;
    case "forecast":
      return `🔒 sees the next 3 commits: ${cards(d.cards)}`;
    case "audit":
      return `🔍 audits ${name(d.target)}`;
    case "audit_result":
      return `🔒 learns ${name(d.target)} is ${d.team}`;
    case "audit_report":
      return `📣 reports: ${name(d.target)} is ${d.claimedTeam}`;
    case "shutdown":
      return `⏻ SHUTS DOWN ${name(d.target)}`;
    case "not_rogue":
      return `${name(d.seat)} is not the Rogue Core.`;
    case "new_round":
      return `🔁 Round ${d.round} · Lead Engineer: ${name(d.lead)}`;
    case "game_over":
      return `🏁 ${d.winner === "aligned" ? "ALIGNED WIN" : "MISALIGNED WIN"}: ${d.reason}`;
    default:
      return null;
  }
};
