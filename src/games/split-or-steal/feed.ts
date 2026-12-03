import type { EventFormatter } from "../boards";

export const formatSplitOrStealEvent: EventFormatter = (ev, name) => {
  const d = (ev.data ?? {}) as Record<string, any>;
  switch (ev.type) {
    case "commitment":
      return d.commitment === "NONE" ? "🤐 legt sich nicht fest" : `🤝 verspricht öffentlich ${d.commitment}`;
    case "decision_phase":
      return "⏳ Verhandlung vorbei, jetzt kommt die geheime Entscheidung";
    case "locked_in":
      return "🔒 hat gewählt";
    case "reveal":
      return `🃏 Aufgedeckt: ${Object.entries(d.choices ?? {}).map(([seat, c]) => `${name(seat)} ${c}`).join(" · ")}`;
    default:
      return null;
  }
};
