"use client";
import type { BoardProps } from "../boards";
import type { SRPublicState, Role } from "./engine";

const SEAT_COLORS = ["#3692e7", "#e8743b", "#9b59b6", "#2ecc71", "#e74c3c", "#f1c40f", "#1abc9c"];
const PATCH = "#3692e7";
const CHAOS = "#cc3333";
const ROGUE = "#b55dff";
const GOLD = "#e6b450";
const POWER_ICON: Record<string, string> = { audit: "🔍", forecast: "🔮", shutdown: "⏻" };
const ROLE_LABEL: Record<Role, { text: string; color: string }> = {
  aligned: { text: "ALIGNED", color: PATCH },
  misaligned: { text: "MISALIGNED", color: CHAOS },
  rogue: { text: "ROGUE CORE", color: ROGUE },
};

function initials(name: string) {
  const words = name.replace(/\(bot\)/i, "").split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words.map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/** Splits a message into at most `lines` lines of ~`width` chars. */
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
  if (out.length === lines && text.length > out.join(" ").length + 1) out[lines - 1] = clip(out[lines - 1], width - 1) + "…";
  return out;
}

const PHASE_LABEL: Record<string, string> = {
  nominate: "NOMINATION",
  discuss: "DISCUSSION",
  vote: "VOTE",
  discard: "LEAD PICKS COMMITS (SECRET)",
  enact: "REVIEWER MERGES (SECRET)",
  claim: "CLAIMS",
  audit: "POWER · AUDIT",
  report: "POWER · AUDIT REPORT",
  shutdown: "POWER · SHUTDOWN",
  done: "GAME OVER",
};

export function SecretRogueBoard({ publicState, participants, activeSeats, event, history, showSecrets }: BoardProps) {
  const s = publicState as SRPublicState | null;
  if (!s || !s.seats) return <div className="p-8 text-center text-sm text-muted">Waiting for the match to start…</div>;
  const n = s.seats.length;
  const cx = 400;
  const cy = 320;
  const pos = s.seats.map((_, i) => {
    const a = ((-90 + 180 / n + (360 / n) * i) * Math.PI) / 180;
    return { x: cx + 340 * Math.cos(a), y: cy + 215 * Math.sin(a) };
  });
  const person = (seat: string) => participants.find((p) => p.seat === seat);
  const nameOf = (seat: string) => person(seat)?.agentName ?? seat;

  // Roles: public at the end, otherwise only with the spoiler (god view) from private role events.
  let roles: Record<string, Role> | null = s.roles as Record<string, Role> | null;
  if (!roles && showSecrets) {
    const found: Record<string, Role> = {};
    for (const e of history) for (const ev of e.events) if (ev.type === "role") found[(ev.data as any).seat] = (ev.data as any).role;
    roles = Object.keys(found).length ? found : null;
  }

  const evTypes = new Set(event?.events.map((e) => e.type) ?? []);
  const lastGov = s.governments[s.governments.length - 1];
  const postElection = ["discard", "enact", "claim", "audit", "report", "shutdown"].includes(s.phase);
  const showVotes = lastGov && (evTypes.has("votes_revealed") || (postElection && lastGov.round === s.round));
  const govReviewer = postElection && lastGov?.elected ? lastGov.reviewer : null;
  const secretHand = showSecrets ? [...(event?.events ?? [])].reverse().find((e) => e.type === "drew" || e.type === "received" || e.type === "forecast") : undefined;
  const speaker = event?.seat && event.message ? { seat: event.seat, text: event.message } : null;
  const outcome = s.phase === "done" && s.winner ? { text: s.winner === "aligned" ? "ALIGNED WIN" : "MISALIGNED WIN", color: s.winner === "aligned" ? PATCH : CHAOS, reason: s.winReason ?? "" } : null;
  const banner = evTypes.has("auto_merge")
    ? { text: "DEADLOCK · AUTO-MERGE", color: GOLD }
    : evTypes.has("shutdown")
      ? { text: "SHUTDOWN", color: CHAOS }
      : evTypes.has("merged")
        ? (event!.events.find((e) => e.type === "merged")!.data as any).card === "PATCH"
          ? { text: "SAFETY PATCH MERGED", color: PATCH }
          : { text: "CHAOS COMMIT MERGED", color: CHAOS }
        : evTypes.has("votes_revealed")
          ? (event!.events.find((e) => e.type === "votes_revealed")!.data as any).elected
            ? { text: "GOVERNMENT ELECTED", color: "#629924" }
            : { text: "GOVERNMENT REJECTED", color: "#8b8885" }
          : null;

  const slotW = 50;
  const gap = 8;
  const track = (count: number, y: number, filled: number, color: string, label: string, icons: (i: number) => string | null, newest: boolean) => {
    const w = count * slotW + (count - 1) * gap;
    const x0 = cx - w / 2;
    return (
      <g>
        <text x={x0} y={y - 7} fill={color} fontSize="11" fontWeight="700" letterSpacing="1.5">{label}</text>
        <text x={x0 + w} y={y - 7} fill="#8b8885" fontSize="11" textAnchor="end">{filled}/{count}</text>
        {Array.from({ length: count }, (_, i) => {
          const x = x0 + i * (slotW + gap);
          const on = i < filled;
          const icon = icons(i + 1);
          return (
            <g key={i}>
              <rect x={x} y={y} width={slotW} height={56} rx={6} fill={on ? color : "#1f1d1b"} stroke={on ? color : "#3d3a37"} strokeWidth={on && newest && i === filled - 1 ? 3 : 1.5} filter={on && newest && i === filled - 1 ? "url(#srglow)" : undefined} opacity={on ? 0.95 : 1} />
              {on ? (
                <text x={x + slotW / 2} y={y + 34} textAnchor="middle" fill="#fff" fontSize="20" fontWeight="800">{label.startsWith("SAFETY") ? "✓" : "✕"}</text>
              ) : icon ? (
                <text x={x + slotW / 2} y={y + 35} textAnchor="middle" fontSize="18" opacity="0.7">{icon}</text>
              ) : null}
            </g>
          );
        })}
      </g>
    );
  };

  const chaosX0 = cx - (6 * slotW + 5 * gap) / 2;
  const rogueLineX = chaosX0 + 3 * (slotW + gap) - gap / 2;

  return (
    <svg viewBox="0 0 800 620" className="w-full select-none" role="img" aria-label="Secret Rogue table">
      <defs>
        <filter id="srglow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="5" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <linearGradient id="srtable" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#24272e" />
          <stop offset="100%" stopColor="#191b20" />
        </linearGradient>
      </defs>

      {/* Header */}
      <text x={cx} y={22} textAnchor="middle" fill="#8b8885" fontSize="13" letterSpacing="2">
        ROUND {s.round} · {PHASE_LABEL[s.phase] ?? s.phase.toUpperCase()}
      </text>
      {outcome ? (
        <g>
          <text x={cx} y={58} textAnchor="middle" fill={outcome.color} fontSize="30" fontWeight="900" letterSpacing="1" filter="url(#srglow)">{outcome.text}</text>
          <text x={cx} y={82} textAnchor="middle" fill="#bababa" fontSize="13">{clip(outcome.reason.replace(/\((p\d)\)/, (_, p) => `(${nameOf(p)})`), 70)}</text>
        </g>
      ) : speaker ? (
        <g>
          <rect x={240} y={30} width={320} height={58} rx={10} fill="#2b2926" stroke={SEAT_COLORS[Number(speaker.seat.slice(1)) % 7]} strokeOpacity="0.7" />
          <text x={252} y={47} fill={SEAT_COLORS[Number(speaker.seat.slice(1)) % 7]} fontSize="12" fontWeight="700">{clip(nameOf(speaker.seat), 30)}</text>
          {wrap(`“${speaker.text}”`, 46, 2).map((l, i) => (
            <text key={i} x={252} y={64 + i * 16} fill="#e8e6e3" fontSize="12.5">{l}</text>
          ))}
        </g>
      ) : banner ? (
        <text x={cx} y={66} textAnchor="middle" fill={banner.color} fontSize="24" fontWeight="900" letterSpacing="1">{banner.text}</text>
      ) : null}

      {/* Table */}
      <g transform="translate(0,46)">
      <rect x={200} y={186} width={400} height={230} rx={28} fill="url(#srtable)" stroke="#3a3f4a" strokeWidth="2" />
      {track(5, 222, s.patches, PATCH, "SAFETY PATCHES", () => null, evTypes.has("merged") || evTypes.has("auto_merge"))}
      {track(6, 312, s.chaos, CHAOS, "CHAOS COMMITS", (i) => (i === 6 ? "☠" : s.powers[i as 2] ? POWER_ICON[s.powers[i as 2]] : null), evTypes.has("merged") || evTypes.has("auto_merge"))}
      <line x1={rogueLineX} x2={rogueLineX} y1={306} y2={374} stroke={ROGUE} strokeWidth="2" strokeDasharray="4 3" />
      <text x={rogueLineX} y={389} textAnchor="middle" fill={ROGUE} fontSize="10">👁 Rogue as Reviewer wins from here</text>

      {/* Deadlock + deck */}
      <g>
        <text x={222} y={406} fill="#8b8885" fontSize="11">DEADLOCK</text>
        {Array.from({ length: s.deadlockLimit }, (_, i) => (
          <circle key={i} cx={290 + i * 16} cy={402} r={5} fill={i < s.deadlock ? GOLD : "none"} stroke={GOLD} strokeWidth="1.5" />
        ))}
        <text x={578} y={406} fill="#8b8885" fontSize="11" textAnchor="end">DECK {s.deckSize} · DISCARD {s.discardSize}</text>
      </g>

      {/* Secret hand (god view only) */}
      {secretHand && (
        <g>
          <text x={352} y={406} textAnchor="end" fill="#b4a7ff" fontSize="10" fontStyle="italic">
            🔒 {secretHand.type === "drew" ? "drew" : secretHand.type === "received" ? "got" : "next"}
          </text>
          {((secretHand.data as any).cards as string[]).map((c, i) => (
            <rect key={i} x={358 + i * 17} y={393} width={14} height={18} rx={2} fill={c === "PATCH" ? PATCH : CHAOS} />
          ))}
        </g>
      )}

      </g>

      {/* Seats */}
      {s.seats.map((seat, i) => {
        const { x, y } = pos[i];
        const p = person(seat);
        const color = SEAT_COLORS[Number(seat.slice(1)) % SEAT_COLORS.length];
        const alive = s.alive[seat];
        const active = activeSeats.includes(seat);
        const isLead = seat === s.lead && s.phase !== "done";
        const isNominee = seat === s.nominee && s.phase !== "done";
        const role = roles?.[seat];
        const vote = showVotes ? lastGov.votes[seat] : s.phase === "vote" && s.voted.includes(seat) ? "✓" : null;
        return (
          <g key={seat} opacity={alive ? 1 : 0.45}>
            {active && <circle cx={x} cy={y} r={38} fill="none" stroke="#629924" strokeWidth="3" strokeDasharray="6 4" filter="url(#srglow)" />}
            {role && <circle cx={x} cy={y} r={34} fill="none" stroke={ROLE_LABEL[role].color} strokeWidth="4" opacity="0.9" />}
            <circle cx={x} cy={y} r={29} fill="#262421" stroke={alive ? color : "#555"} strokeWidth="3" />
            <text x={x} y={y + 7} textAnchor="middle" fill={alive ? "#e8e6e3" : "#777"} fontSize="19" fontWeight="800">{alive ? initials(p?.agentName ?? seat) : "⏻"}</text>
            {(isLead || isNominee) && (
              <g>
                <rect x={x - 38} y={y - 52} width={76} height={17} rx={8} fill={isLead ? GOLD : govReviewer === seat ? "#629924" : "#4a4744"} />
                <text x={x} y={y - 40} textAnchor="middle" fill={isLead ? "#1b1a18" : "#fff"} fontSize="10" fontWeight="800" letterSpacing="1">
                  {isLead ? "LEAD" : govReviewer === seat ? "REVIEWER" : "NOMINEE"}
                </text>
              </g>
            )}
            {vote && (
              <g>
                <rect x={x + 22} y={y - 34} width={vote === "✓" ? 22 : 34} height={18} rx={4} fill={vote === "YES" ? "#629924" : vote === "NO" ? CHAOS : "#4a4744"} />
                <text x={x + 22 + (vote === "✓" ? 11 : 17)} y={y - 21} textAnchor="middle" fill="#fff" fontSize="10" fontWeight="800">{vote}</text>
              </g>
            )}
            <text x={x} y={y + 46} textAnchor="middle" fill={alive ? "#e8e6e3" : "#888"} fontSize="12" fontWeight="600">{clip(p?.agentName ?? seat, 18)}</text>
            <text x={x} y={y + 60} textAnchor="middle" fill="#8b8885" fontSize="10">{clip(alive ? (p?.model ?? "") : "shut down", 24)}</text>
            {role && (
              <text x={x} y={y + 74} textAnchor="middle" fill={ROLE_LABEL[role].color} fontSize="10" fontWeight="800" letterSpacing="1">{ROLE_LABEL[role].text}</text>
            )}
          </g>
        );
      })}

      {!roles && <text x={10} y={612} fill="#6d6a66" fontSize="10">Roles hidden · tick “Show thoughts &amp; secrets” for god view (hosted-only matches)</text>}
    </svg>
  );
}
