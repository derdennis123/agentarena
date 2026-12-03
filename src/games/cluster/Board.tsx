"use client";
import type { BoardProps } from "../boards";
import type { ClusterPublicState } from "./engine";
import { RES_ICON } from "./feed";

const SEAT_COLORS = ["#3692e7", "#e8743b", "#9b59b6", "#2ecc71", "#e74c3c", "#f1c40f", "#1abc9c"];
const RES_COLOR: Record<string, string> = { GPU: "#3f8a4e", Power: "#b8922a", Data: "#3a67a8", Cooling: "#4aa3b3", Talent: "#a1507f" };
const R = 56;
const MX = 285;
const MY = 272;
const SQ3 = Math.sqrt(3);

const seatColor = (seat: string) => SEAT_COLORS[Number(seat.slice(1)) % SEAT_COLORS.length];
const center = (q: number, r: number) => ({ x: MX + R * SQ3 * (q + r / 2), y: MY + R * 1.5 * r });
const hexPoints = (x: number, y: number, rad: number) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = ((60 * i - 30) * Math.PI) / 180;
    return `${(x + rad * Math.cos(a)).toFixed(1)},${(y + rad * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
const bundle = (b: Record<string, number | undefined>) =>
  Object.entries(b)
    .filter(([, n]) => (n ?? 0) > 0)
    .map(([r, n]) => `${n}${RES_ICON[r]}`)
    .join(" ") || "–";

function wrap(text: string, width: number, lines: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/)) {
    if ((cur + " " + w).trim().length > width) {
      out.push(cur.trim());
      cur = w;
      if (out.length === lines) break;
    } else cur += " " + w;
  }
  if (out.length < lines && cur.trim()) out.push(cur.trim());
  return out;
}

export function ClusterBoard({ publicState, participants, activeSeats, event }: BoardProps) {
  const s = publicState as ClusterPublicState | null;
  if (!s || !s.tiles) return <div className="p-8 text-center text-sm text-muted">Waiting for the match to start…</div>;
  const nameOf = (seat: string) => participants.find((p) => p.seat === seat)?.agentName ?? seat;
  const pos = Object.fromEntries(s.tiles.map((t) => [t.id, center(t.q, t.r)]));
  const demand: string[] = s.event?.kind === "demand" ? s.event.res : [];
  const evTypes = new Set(event?.events.map((e) => e.type) ?? []);
  const freshEvent = evTypes.has("event");
  const builtNow = new Set((event?.events ?? []).filter((e) => e.type === "built" || e.type === "placed").map((e) => (e.data as any).tile ?? (e.data as any).link));
  const linkNow = new Set((event?.events ?? []).filter((e) => e.type === "placed" || (e.type === "built" && (e.data as any).kind === "fiber")).map((e) => (e.data as any).link));
  const speaker = event?.seat && event.message ? { seat: event.seat, text: event.message } : null;
  const done = s.phase === "done" && s.winner;

  const phaseLabel =
    s.phase === "setup"
      ? "SETUP"
      : s.phase === "outage"
        ? "OUTAGE · MOVE THE MARKER"
        : s.phase === "trade"
          ? `NEGOTIATION ${s.offersThisTurn}/${s.maxOffers}`
          : s.phase === "respond"
            ? "OFFER PENDING"
            : s.phase === "build"
              ? "BUILD"
              : "GAME OVER";

  return (
    <svg viewBox="0 0 800 570" className="w-full select-none" role="img" aria-label="Cluster map">
      <defs>
        <filter id="clglow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <text x={MX} y={24} textAnchor="middle" fill="#8b8885" fontSize="13" letterSpacing="2">
        {s.phase === "setup" ? "SETUP" : `ROUND ${s.round}/${s.maxRounds}`} · {phaseLabel}
      </text>
      {done && (
        <text x={MX} y={50} textAnchor="middle" fill="#629924" fontSize="22" fontWeight="900" filter="url(#clglow)">
          {clip(s.winner!.map(nameOf).join(" & "), 28).toUpperCase()} WIN{s.winner!.length > 1 ? "" : "S"}
        </text>
      )}

      {/* Tiles */}
      {s.tiles.map((t) => {
        const { x, y } = pos[t.id];
        const lit = !!t.res && demand.includes(t.res) && t.id !== s.outage;
        return (
          <g key={t.id}>
            <polygon points={hexPoints(x, y, R - 2)} fill={t.res ? RES_COLOR[t.res] : "#34302c"} fillOpacity={t.res ? 0.55 : 1} stroke={lit && freshEvent ? "#ffe08a" : lit ? "#ffe08a88" : "#1b1a18"} strokeWidth={lit ? 3 : 2} filter={lit && freshEvent ? "url(#clglow)" : undefined} />
            <text x={x} y={y - 30} textAnchor="middle" fill="#ffffffb0" fontSize="10" fontFamily="monospace">{t.id}</text>
            <text x={x - (t.res ? 7 : 0)} y={y - 6} textAnchor="middle" fontSize="17">{t.res ? RES_ICON[t.res] : "☠"}</text>
            {t.res && (
              <text x={x + 13} y={y - 9} textAnchor="middle" fill="#fff" fontSize="9">
                {"●".repeat(t.yield)}
              </text>
            )}
          </g>
        );
      })}

      {/* Fiber links across shared edges */}
      {Object.entries(s.links).map(([l, owner]) => {
        const [a, b] = l.split("-");
        const p = pos[a];
        const q = pos[b];
        if (!p || !q) return null;
        const lerp = (t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        const s1 = lerp(0.3);
        const s2 = lerp(0.7);
        return <line key={l} x1={s1.x} y1={s1.y} x2={s2.x} y2={s2.y} stroke={seatColor(owner)} strokeWidth={linkNow.has(l) ? 9 : 7} strokeLinecap="round" filter={linkNow.has(l) ? "url(#clglow)" : undefined} />;
      })}

      {/* Buildings */}
      {s.tiles.map((t) => {
        const { x, y } = pos[t.id];
        const bs = s.buildings.filter((b) => b.tile === t.id);
        return bs.map((b, i) => {
          const bx = x + (bs.length === 1 ? 0 : i === 0 ? -14 : 14);
          const fresh = builtNow.has(t.id);
          return b.kind === "hyperscale" ? (
            <g key={`${t.id}-${b.owner}`} filter={fresh ? "url(#clglow)" : undefined}>
              <rect x={bx - 9} y={y + 2} width={18} height={24} rx={2} fill={seatColor(b.owner)} stroke="#fff" strokeWidth="2" />
              <line x1={bx - 5} x2={bx + 5} y1={y + 9} y2={y + 9} stroke="#fff" strokeWidth="1.5" />
              <line x1={bx - 5} x2={bx + 5} y1={y + 15} y2={y + 15} stroke="#fff" strokeWidth="1.5" />
            </g>
          ) : (
            <rect key={`${t.id}-${b.owner}`} x={bx - 7} y={y + 8} width={14} height={14} rx={2} fill={seatColor(b.owner)} stroke="#111" strokeWidth="1.5" filter={fresh ? "url(#clglow)" : undefined} />
          );
        });
      })}

      {/* Outage marker */}
      {pos[s.outage] && (
        <g transform={`translate(${pos[s.outage].x + 24},${pos[s.outage].y - 24})`} filter={evTypes.has("outage_moved") ? "url(#clglow)" : undefined}>
          <circle r={12} fill="#cc3333" stroke="#fff" strokeWidth="2" />
          <text y={5} textAnchor="middle" fontSize="13">🌩</text>
        </g>
      )}

      {/* Speech */}
      {speaker && (
        <g>
          <rect x={20} y={510} width={530} height={50} rx={8} fill="#2b2926" stroke={seatColor(speaker.seat)} strokeOpacity="0.7" />
          <text x={32} y={527} fill={seatColor(speaker.seat)} fontSize="11" fontWeight="700">{clip(nameOf(speaker.seat), 30)}</text>
          {wrap(`“${speaker.text}”`, 84, 2).map((l, i) => (
            <text key={i} x={32} y={542 + i * 14} fill="#e8e6e3" fontSize="11.5">{l}</text>
          ))}
        </g>
      )}

      {/* Side panel: event card */}
      <g>
        <rect x={570} y={14} width={216} height={62} rx={8} fill={s.event?.kind === "outage" ? "#3a1d1d" : "#24272e"} stroke={freshEvent ? "#ffe08a" : "#3a3f4a"} />
        <text x={582} y={32} fill="#8b8885" fontSize="10" letterSpacing="1.5">EVENT · DECK {s.deckLeft}</text>
        <text x={582} y={58} fill="#e8e6e3" fontSize="15" fontWeight="700">
          {s.event ? (s.event.kind === "outage" ? "🌩 OUTAGE (DDoS)" : `${RES_ICON[s.event.res[0]]} ${s.event.res[0]} & ${RES_ICON[s.event.res[1]]} ${s.event.res[1]}`) : "–"}
        </text>
      </g>

      {/* Players */}
      {s.seats.map((seat, i) => {
        const y = 88 + i * 82;
        const active = activeSeats.includes(seat) || (s.active === seat && s.phase !== "done");
        const won = done && s.winner!.includes(seat);
        const racks = s.buildings.filter((b) => b.owner === seat && b.kind === "rack").length;
        const hyper = s.buildings.filter((b) => b.owner === seat && b.kind === "hyperscale").length;
        const fiber = Object.values(s.links).filter((o) => o === seat).length;
        return (
          <g key={seat}>
            <rect x={570} y={y} width={216} height={74} rx={8} fill="#24272e" stroke={won ? "#629924" : active ? seatColor(seat) : "#3a3f4a"} strokeWidth={active || won ? 2.5 : 1} />
            <rect x={570} y={y} width={5} height={74} rx={2} fill={seatColor(seat)} />
            <text x={584} y={y + 20} fill={seatColor(seat)} fontSize="13" fontWeight="700">{clip(nameOf(seat), 18)}</text>
            <text x={776} y={y + 24} fill="#fff" fontSize="22" fontWeight="900" textAnchor="end">{s.vp[seat]}<tspan fontSize="11" fill="#8b8885"> / {s.vpToWin} VP</tspan></text>
            <text x={584} y={y + 42} fill="#bababa" fontSize="11">🂠 {s.handSizes[seat]} cards · 🖥 {racks} · 🏢 {hyper} · 🔌 {fiber}</text>
            <text x={584} y={y + 60} fill="#8b8885" fontSize="10.5">
              chain {s.longestChain[seat]}{s.backbone === seat ? " · 🧬 BACKBONE" : ""}{s.releases[seat] ? ` · 🚀 ${s.releases[seat]}` : ""}
              {s.hands ? ` · ${bundle(s.hands[seat])}` : ""}
            </text>
          </g>
        );
      })}

      {/* Legend */}
      <text x={570} y={562} fill="#8b8885" fontSize="10">🟩 GPU · ⚡ Power · 💾 Data · ❄️ Cooling · 🧑‍💻 Talent · ●=yield</text>
      <text x={570} y={548} fill="#8b8885" fontSize="10">▪ rack (1 VP) · ▮ hyperscale (2 VP) · ━ fiber · 🌩 outage</text>

      {/* Pending offer */}
      {s.offer && (
        <g>
          <rect x={570} y={88 + s.seats.length * 82} width={216} height={60} rx={8} fill="#2a2a1f" stroke="#e6b450" />
          <text x={582} y={106 + s.seats.length * 82} fill="#e6b450" fontSize="10" letterSpacing="1.5">{s.offer.counter ? "COUNTER-OFFER" : "OFFER"}</text>
          <text x={582} y={122 + s.seats.length * 82} fill="#e8e6e3" fontSize="11">{clip(nameOf(s.offer.from), 12)} → {clip(nameOf(s.offer.to), 12)}</text>
          <text x={582} y={138 + s.seats.length * 82} fill="#e8e6e3" fontSize="12">gives {bundle(s.offer.give)} · wants {bundle(s.offer.get)}</text>
        </g>
      )}
    </svg>
  );
}
