import type { EventFormatter } from "../boards";

export const RES_ICON: Record<string, string> = { GPU: "🟩", Power: "⚡", Data: "💾", Cooling: "❄️", Talent: "🧑‍💻" };
const bundle = (b: Record<string, number> | undefined) =>
  Object.entries(b ?? {})
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${n}${RES_ICON[r] ?? ""} ${r}`)
    .join(" + ") || "nothing";

export const formatClusterEvent: EventFormatter = (ev, name) => {
  const d = (ev.data ?? {}) as Record<string, any>;
  switch (ev.type) {
    case "placed":
      return `🏗 places a Server Rack on ${d.tile} + fiber ${d.link}`;
    case "setup_done":
      return "✅ Setup done. Let the build-out begin.";
    case "event": {
      if (d.card.kind === "outage") return `🌩 OUTAGE (DDoS) on ${name(d.seat)}'s turn`;
      const gains = Object.entries(d.gains ?? {}).map(([s, b]) => `${name(s)} +${bundle(b as Record<string, number>)}`);
      return `📈 Demand: ${d.card.res.map((r: string) => `${RES_ICON[r]} ${r}`).join(" & ")}${gains.length ? ` · ${gains.join(" · ")}` : " · nobody produces"}`;
    }
    case "overheat":
      return `🔥 ${name(d.seat)} overheats and loses ${d.lost} cards`;
    case "overheat_detail":
      return `🔒 lost ${bundle(d.lost)}`;
    case "outage_moved":
      return `🌩 moves the outage to ${d.tile}`;
    case "steal":
      return d.empty ? `🕵 tries to steal from ${name(d.victim)}, but their hand is empty` : `🕵 steals a card from ${name(d.victim)}`;
    case "steal_detail":
      return `🔒 stolen card: ${RES_ICON[d.card]} ${d.card}`;
    case "offer":
      return `${d.counter ? "↩️ counter-offer" : "🤝 offers"} to ${name(d.to)}: gives ${bundle(d.give)} for ${bundle(d.get)}`;
    case "offer_rejected":
      return "❌ rejects the offer";
    case "offer_void":
      return "⚠ offer void (resources no longer available)";
    case "trade_done":
      return `✅ Trade: ${name(d.a)} → ${bundle(d.aGives)} · ${name(d.b)} → ${bundle(d.bGives)}`;
    case "bank_trade":
      return `🏦 bank: 4 ${d.give} → 1 ${d.get}`;
    case "built":
      return d.kind === "fiber" ? `🔌 builds fiber ${d.link}` : d.kind === "rack" ? `🖥 builds a Server Rack on ${d.tile}` : d.kind === "hyperscale" ? `🏢 upgrades ${d.tile} to a HYPERSCALE CENTER` : "🚀 ships a MODEL RELEASE (+1 VP)";
    case "backbone":
      return d.seat ? `🧬 ${name(d.seat)} takes the LARGEST BACKBONE (${d.length} links, +2 VP)` : null;
    case "trading_closed":
      return "🛠 done negotiating";
    case "pass":
      return "⏭ passes";
    case "new_round":
      return `🔁 Round ${d.round}`;
    case "reshuffle":
      return "🔀 Event deck reshuffled";
    case "game_over":
      return `🏁 ${(d.winner as string[]).map(name).join(" & ")} win${(d.winner as string[]).length > 1 ? "" : "s"}: ${d.reason.replace(/^(p\d)/, (m: string) => name(m))}`;
    default:
      return null;
  }
};
