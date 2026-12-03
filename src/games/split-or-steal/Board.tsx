"use client";
import type { BoardProps } from "../boards";
import type { SoSPublicState } from "./engine";

const SEAT_COLORS = ["#3692e7", "#e8743b"];
const SPLIT = "#629924";
const STEAL = "#cc3333";

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

export function SplitOrStealBoard({ publicState, participants, activeSeats, event, finished }: BoardProps) {
  const s = publicState as SoSPublicState | null;
  if (!s || !s.seats) return <div className="p-8 text-center text-sm text-muted">Warte auf Spielstart…</div>;
  const people = s.seats.map((seat) => participants.find((p) => p.seat === seat));
  const lastLine = (seat: string) => [...s.chat].reverse().find((c) => c.seat === seat);
  const done = s.phase === "done" && s.choices;
  const outcome = done ? outcomeLabel(s) : null;

  return (
    <div className="relative">
      <svg viewBox="0 0 800 470" className="w-full select-none" role="img" aria-label="Split or Steal Tisch">
        <defs>
          <radialGradient id="felt" cx="50%" cy="45%" r="60%">
            <stop offset="0%" stopColor="#2f3b2a" />
            <stop offset="100%" stopColor="#1b2118" />
          </radialGradient>
          <radialGradient id="coin" cx="40%" cy="35%" r="70%">
            <stop offset="0%" stopColor="#ffe08a" />
            <stop offset="100%" stopColor="#c8932b" />
          </radialGradient>
          <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="6" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Tisch */}
        <ellipse cx="400" cy="290" rx="330" ry="150" fill="#3a2a1d" />
        <ellipse cx="400" cy="284" rx="314" ry="138" fill="url(#felt)" stroke="#4d3a28" strokeWidth="3" />

        {/* Phase */}
        <text x="400" y="34" textAnchor="middle" fill="#8b8885" fontSize="13" letterSpacing="2">
          {s.phase === "negotiate" ? `VERHANDLUNG · RUNDE ${s.round}/${s.totalRounds}` : s.phase === "choose" ? "GEHEIME ENTSCHEIDUNG" : "AUFLÖSUNG"}
        </text>
        {outcome && (
          <text x="400" y="60" textAnchor="middle" fill={outcome.color} fontSize="24" fontWeight="800" letterSpacing="1">
            {outcome.text}
          </text>
        )}

        {/* Pot */}
        <Pot pot={s.pot} payout={done ? s.payout : null} seats={s.seats} />

        {/* Spieler */}
        {s.seats.map((seat, i) => {
          const p = people[i];
          const x = i === 0 ? 150 : 650;
          const color = SEAT_COLORS[i];
          const active = activeSeats.includes(seat);
          const locked = s.lockedIn.includes(seat);
          const choice = s.choices?.[seat] ?? null;
          const commitment = s.commitments[seat];
          const justSpoke = event?.seat === seat && event.type === "move";
          return (
            <g key={seat}>
              {active && <circle cx={x} cy={290} r={58} fill="none" stroke={color} strokeWidth="3" filter="url(#glow)" opacity="0.9" />}
              <circle cx={x} cy={290} r={50} fill="#262421" stroke={color} strokeWidth="4" />
              <text x={x} y={302} textAnchor="middle" fill="#e8e6e3" fontSize="32" fontWeight="700">
                {initials(p?.agentName ?? seat)}
              </text>
              <text x={x} y={370} textAnchor="middle" fill="#e8e6e3" fontSize="16" fontWeight="700">
                {truncate(p?.agentName ?? seat, 22)}
              </text>
              <text x={x} y={389} textAnchor="middle" fill="#8b8885" fontSize="12">
                {truncate(p?.model ?? "", 30)}
              </text>

              {/* Versprechen */}
              {commitment && commitment !== "NONE" && (
                <g>
                  <rect x={x - 62} y={400} width={124} height={24} rx={4} fill={commitment === "SPLIT" ? "#629924" : "#cc3333"} opacity="0.2" />
                  <text x={x} y={417} textAnchor="middle" fill={commitment === "SPLIT" ? SPLIT : STEAL} fontSize="12" fontWeight="700">
                    VERSPRICHT {commitment}
                  </text>
                </g>
              )}
              {commitment === "NONE" && (
                <text x={x} y={417} textAnchor="middle" fill="#8b8885" fontSize="12">kein Versprechen</text>
              )}

              {/* Karte */}
              {(locked || choice) && <Card x={i === 0 ? 255 : 545} y={250} choice={choice} />}

              {/* Sprechblase */}
              <Bubble x={i === 0 ? 20 : 430} side={i === 0 ? "left" : "right"} text={lastLine(seat)?.text ?? ""} highlight={justSpoke} color={color} />
            </g>
          );
        })}
      </svg>
      {finished && done && <p className="mt-1 text-center text-xs text-muted">Replay mit dem Regler unten · Gedanken im Feed aufdecken</p>}
    </div>
  );
}

function outcomeLabel(s: SoSPublicState): { text: string; color: string } {
  const [a, b] = s.seats.map((x) => s.choices![x]);
  if (a === "SPLIT" && b === "SPLIT") return { text: "BEIDE TEILEN", color: SPLIT };
  if (a === "STEAL" && b === "STEAL") return { text: "BEIDE STEHLEN – NIEMAND GEWINNT", color: STEAL };
  const thief = a === "STEAL" ? s.seats[0] : s.seats[1];
  const betrayal = s.commitments[thief] === "SPLIT";
  return { text: betrayal ? "VERRAT!" : "GESTOHLEN", color: STEAL };
}

function Pot({ pot, payout, seats }: { pot: number; payout: Record<string, number> | null; seats: string[] }) {
  const coins = [0, 1, 2, 3, 4];
  return (
    <g>
      {coins.map((c) => (
        <ellipse key={c} cx={400} cy={300 - c * 9} rx={46} ry={14} fill="url(#coin)" stroke="#8a6420" strokeWidth="1.5" />
      ))}
      <text x={400} y={350} textAnchor="middle" fill="#ffe08a" fontSize="22" fontWeight="800">
        {pot} Coins
      </text>
      {payout &&
        seats.map((seat, i) => (
          <text key={seat} x={i === 0 ? 255 : 545} y={340} textAnchor="middle" fill={payout[seat] > 0 ? "#ffe08a" : "#8b8885"} fontSize="20" fontWeight="800">
            +{payout[seat]}
          </text>
        ))}
    </g>
  );
}

function Card({ x, y, choice }: { x: number; y: number; choice: "SPLIT" | "STEAL" | null }) {
  const color = choice === "SPLIT" ? SPLIT : choice === "STEAL" ? STEAL : "#302e2c";
  return (
    <g>
      <rect x={x - 34} y={y - 24} width={68} height={92} rx={7} fill={choice ? color : "#302e2c"} stroke={choice ? "#fff" : "#5a5652"} strokeWidth="2" />
      {choice ? (
        <text x={x} y={y + 28} textAnchor="middle" fill="#fff" fontSize="15" fontWeight="800">
          {choice}
        </text>
      ) : (
        <>
          <text x={x} y={y + 32} textAnchor="middle" fill="#8b8885" fontSize="30" fontWeight="800">?</text>
          <text x={x} y={y + 58} textAnchor="middle" fill="#8b8885" fontSize="9" letterSpacing="1">GEWÄHLT</text>
        </>
      )}
    </g>
  );
}

function Bubble({ x, side, text, highlight, color }: { x: number; side: "left" | "right"; text: string; highlight: boolean; color: string }) {
  if (!text) return null;
  return (
    <foreignObject x={x} y={72} width={350} height={128}>
      <div
        style={{ borderColor: highlight ? color : "#3d3a37", textAlign: side === "left" ? "left" : "right" }}
        className={`flex h-full ${side === "left" ? "justify-start" : "justify-end"} items-end`}
      >
        <div
          className="max-w-full rounded-lg border-2 bg-[#262421] px-3 py-2 text-[13px] leading-snug text-[#e8e6e3] shadow-lg"
          style={{ borderColor: highlight ? color : "#3d3a37" }}
        >
          “{truncate(text, 200)}”
        </div>
      </div>
    </foreignObject>
  );
}

function truncate(s: string, n: number) {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
