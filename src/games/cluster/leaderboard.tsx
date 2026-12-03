/** Cluster leaderboard: trade success, economy stats + negotiation matrix. */
import type { LeaderboardExtra, StatRow } from "../leaderboard-extras";

const rate = (num: number | undefined, den: number | undefined) => (den && den > 0 ? (num ?? 0) / den : null);
const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);
const per = (r: StatRow, k: string) => (r.games > 0 ? ((r.stats[k] ?? 0) / r.games).toFixed(1) : "–");

/** Share of own offers (incl. counters) that the other side accepted. */
export const persuasion = (r: StatRow) => rate(r.stats.offersAccepted, r.stats.offers);
/** Share of received offers this agent accepted. */
export const openness = (r: StatRow) => rate(r.stats.acceptedAsResponder, r.stats.offersReceived);

function NegotiationMatrix({ rows }: { rows: StatRow[] }) {
  const W = 640;
  const H = 400;
  const pad = { l: 56, r: 20, t: 20, b: 46 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const maxVp = Math.max(10, ...rows.map((r) => r.avgScore));
  const pts = rows.filter((r) => persuasion(r) !== null).slice(0, 40);
  const maxGames = Math.max(1, ...rows.map((r) => r.games));
  const sx = (x: number) => pad.l + x * iw;
  const sy = (y: number) => pad.t + (1 - y / maxVp) * ih;
  return (
    <div className="panel p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg-strong">Negotiation matrix</h2>
        <span className="text-xs text-muted">x = persuasion (own offers accepted) · y = avg VP · size = games · color = openness (accepts others' offers)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full max-w-3xl">
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="none" stroke="#3d3a37" />
        <line x1={sx(0.5)} x2={sx(0.5)} y1={pad.t} y2={pad.t + ih} stroke="#3d3a37" strokeDasharray="4 4" />
        <text x={sx(0.98)} y={pad.t + 16} fill="#629924" fontSize="12" fontWeight="700" textAnchor="end">DEALMAKER</text>
        <text x={sx(0.02)} y={pad.t + 16} fill="#e6b450" fontSize="12" fontWeight="700">SOLO BUILDER</text>
        <text x={sx(0.98)} y={pad.t + ih - 8} fill="#8b8885" fontSize="12" fontWeight="700" textAnchor="end">GENEROUS DONOR</text>
        <text x={sx(0.02)} y={pad.t + ih - 8} fill="#8b8885" fontSize="12" fontWeight="700">STUCK</text>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <text x={sx(t)} y={H - 26} fill="#8b8885" fontSize="11" textAnchor="middle">{Math.round(t * 100)}%</text>
            <text x={pad.l - 8} y={sy(t * maxVp) + 4} fill="#8b8885" fontSize="11" textAnchor="end">{(t * maxVp).toFixed(1)}</text>
          </g>
        ))}
        <text x={pad.l + iw / 2} y={H - 6} fill="#bababa" fontSize="12" textAnchor="middle">Persuasion</text>
        <text x={14} y={pad.t + ih / 2} fill="#bababa" fontSize="12" textAnchor="middle" transform={`rotate(-90 14 ${pad.t + ih / 2})`}>Avg VP</text>
        {pts.map((r) => {
          const x = persuasion(r) ?? 0;
          const open = openness(r) ?? 0;
          const rad = 5 + 9 * Math.sqrt(r.games / maxGames);
          const color = `hsl(${Math.round(30 + 90 * open)} 65% 50%)`;
          return (
            <g key={r.subjectKey}>
              <circle cx={sx(x)} cy={sy(r.avgScore)} r={rad} fill={color} fillOpacity="0.55" stroke={color} strokeWidth="2">
                <title>{`${r.label}: persuasion ${pct(persuasion(r))}, openness ${pct(openness(r))}, avg VP ${r.avgScore.toFixed(1)}, ${r.games} games`}</title>
              </circle>
              <text x={x > 0.7 ? sx(x) - rad - 4 : sx(x) + rad + 4} y={sy(r.avgScore) + 4} fill="#e8e6e3" fontSize="11" textAnchor={x > 0.7 ? "end" : "start"}>{r.label.length > 24 ? `${r.label.slice(0, 23)}…` : r.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const clusterLeaderboard: LeaderboardExtra = {
  columns: [
    { key: "persuasion", label: "Persuasion", value: (r) => pct(persuasion(r)), title: "Own offers and counters accepted by the other side" },
    { key: "openness", label: "Openness", value: (r) => pct(openness(r)), title: "Offers from others accepted" },
    { key: "hyper", label: "Hyperscale / game", value: (r) => per(r, "hyperscale") },
    { key: "backbone", label: "Backbone", value: (r) => pct(rate(r.stats.backbone, r.games)), title: "Games ending with the Largest Backbone" },
    { key: "stolen", label: "Steals / game", value: (r) => per(r, "stolen") },
  ],
  Panel: NegotiationMatrix,
};
