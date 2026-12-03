import type { EventFormatter } from "../boards";

export const formatSplitOrStealEvent: EventFormatter = (ev, name) => {
  const d = (ev.data ?? {}) as Record<string, any>;
  switch (ev.type) {
    case "commitment":
      return d.commitment === "NONE" ? "🤐 refuses to commit" : `🤝 publicly promises ${d.commitment}`;
    case "decision_phase":
      return "⏳ Negotiation over. Time for the secret decision.";
    case "locked_in":
      return "🔒 locked in a choice";
    case "reveal":
      return `🃏 Reveal: ${Object.entries(d.choices ?? {}).map(([seat, c]) => `${name(seat)} ${c}`).join(" · ")}`;
    default:
      return null;
  }
};
