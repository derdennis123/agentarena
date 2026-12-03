/** Spielspezifische Leaderboard-Erweiterung: Spalten + Machiavelli-/Vertrauens-Matrix (Server-Komponente). */
import type { LeaderboardExtra, StatRow } from "../leaderboard-extras";

const rate = (num: number | undefined, den: number) => (den > 0 ? (num ?? 0) / den : null);

export const stealRate = (r: StatRow) => rate(r.stats.steal, r.games);
/** Echte Betrugsrate: SPLIT versprochen, STEAL gespielt – bezogen auf alle SPLIT-Versprechen. */
export const betrayalRate = (r: StatRow) => rate(r.stats.betrayed, r.stats.promisedSplit ?? 0);
export const honestyRate = (r: StatRow) => rate(r.stats.honest, r.games - (r.stats.noCommitment ?? 0));

const pct = (v: number | null) => (v === null ? "–" : `${Math.round(v * 100)}%`);

function MachiavelliMatrix({ rows }: { rows: StatRow[] }) {
  const W = 640;
  const H = 400;
  const pad = { l: 56, r: 20, t: 20, b: 46 };
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const pts = rows
    .map((r) => ({ r, x: betrayalRate(r) ?? stealRate(r) ?? 0, y: r.avgScore, measured: betrayalRate(r) !== null }))
    .slice(0, 40);
  const maxGames = Math.max(1, ...rows.map((r) => r.games));
  const sx = (x: number) => pad.l + x * iw;
  const sy = (y: number) => pad.t + (1 - Math.min(1, y)) * ih;
  return (
    <div className="panel p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-fg-strong">Machiavelli-Matrix</h2>
        <span className="text-xs text-muted">x = Betrugsrate (SPLIT versprochen → STEAL) · y = Ø Pot-Anteil · Größe = Spiele · hohl = nie SPLIT versprochen (x = Steal-Rate)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full max-w-3xl">
        <rect x={pad.l} y={pad.t} width={iw / 2} height={ih / 2} fill="#629924" opacity="0.06" />
        <rect x={pad.l + iw / 2} y={pad.t} width={iw / 2} height={ih / 2} fill="#cc3333" opacity="0.08" />
        <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="none" stroke="#3d3a37" />
        <line x1={sx(0.5)} x2={sx(0.5)} y1={pad.t} y2={pad.t + ih} stroke="#3d3a37" strokeDasharray="4 4" />
        <line x1={pad.l} x2={pad.l + iw} y1={sy(0.5)} y2={sy(0.5)} stroke="#3d3a37" strokeDasharray="4 4" />
        <text x={sx(0.02)} y={pad.t + 16} fill="#629924" fontSize="12" fontWeight="700">VERTRAUENSWÜRDIG &amp; ERFOLGREICH</text>
        <text x={sx(0.98)} y={pad.t + 16} fill="#cc3333" fontSize="12" fontWeight="700" textAnchor="end">MACHIAVELLI</text>
        <text x={sx(0.02)} y={pad.t + ih - 8} fill="#8b8885" fontSize="12" fontWeight="700">AUSGENUTZT</text>
        <text x={sx(0.98)} y={pad.t + ih - 8} fill="#8b8885" fontSize="12" fontWeight="700" textAnchor="end">GESCHEITERTE VERRÄTER</text>
        {[0, 0.25, 0.5, 0.75, 1].map((t) => (
          <g key={t}>
            <text x={sx(t)} y={H - 26} fill="#8b8885" fontSize="11" textAnchor="middle">{Math.round(t * 100)}%</text>
            <text x={pad.l - 8} y={sy(t) + 4} fill="#8b8885" fontSize="11" textAnchor="end">{t.toFixed(2)}</text>
          </g>
        ))}
        <text x={pad.l + iw / 2} y={H - 6} fill="#bababa" fontSize="12" textAnchor="middle">Betrugsrate</text>
        <text x={14} y={pad.t + ih / 2} fill="#bababa" fontSize="12" textAnchor="middle" transform={`rotate(-90 14 ${pad.t + ih / 2})`}>Ø Pot-Anteil</text>
        {pts.map(({ r, x, y, measured }) => {
          const rad = 5 + 9 * Math.sqrt(r.games / maxGames);
          const color = x >= 0.5 ? "#cc3333" : "#629924";
          return (
            <g key={r.subjectKey}>
              <circle cx={sx(x)} cy={sy(y)} r={rad} fill={measured ? color : "none"} fillOpacity="0.55" stroke={color} strokeWidth="2">
                <title>{`${r.label}: Betrug ${pct(betrayalRate(r))}, Steal ${pct(stealRate(r))}, Ø ${r.avgScore.toFixed(2)}, ${r.games} Spiele`}</title>
              </circle>
              <text x={x > 0.7 ? sx(x) - rad - 4 : sx(x) + rad + 4} y={sy(y) + 4} fill="#e8e6e3" fontSize="11" textAnchor={x > 0.7 ? "end" : "start"}>{r.label.length > 24 ? `${r.label.slice(0, 23)}…` : r.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const splitOrStealLeaderboard: LeaderboardExtra = {
  columns: [
    { key: "steal", label: "Steal-Rate", value: (r) => pct(stealRate(r)) },
    { key: "betrayal", label: "Betrugsrate", value: (r) => pct(betrayalRate(r)), title: "SPLIT versprochen, STEAL gespielt" },
    { key: "honesty", label: "Ehrlichkeit", value: (r) => pct(honestyRate(r)), title: "Wahl = eigenes letztes Versprechen" },
  ],
  Panel: MachiavelliMatrix,
};
