"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EventView, MatchView, ParticipantView } from "@core/match/view";
import { BOARDS, EVENT_FORMATTERS, FallbackBoard, type EventFormatter } from "@games/boards";

const SEAT_COLORS = ["#3692e7", "#e8743b", "#9b59b6", "#2ecc71", "#e74c3c", "#f1c40f", "#1abc9c"];
export const seatColor = (seat: string | null) => (seat ? SEAT_COLORS[Number(seat.slice(1)) % SEAT_COLORS.length] : "#8b8885");

export function MatchViewer({ initial }: { initial: MatchView }) {
  const [view, setView] = useState(initial);
  const [step, setStep] = useState<number | null>(null); // null = live (letzter Schritt)
  const [showThoughts, setShowThoughts] = useState(false);
  const [playing, setPlaying] = useState(false);

  // Live-Updates via SSE
  useEffect(() => {
    if (initial.status !== "running") return;
    const es = new EventSource(`/api/matches/${initial.id}/stream`);
    es.addEventListener("snapshot", (e) => setView(JSON.parse((e as MessageEvent).data)));
    es.addEventListener("update", (e) => {
      const u = JSON.parse((e as MessageEvent).data) as { events: EventView[]; activeSeats: string[]; status: string };
      setView((v) => {
        const known = new Set(v.events.map((x) => x.seq));
        return { ...v, activeSeats: u.activeSeats, status: u.status, events: [...v.events, ...u.events.filter((x) => !known.has(x.seq))] };
      });
    });
    es.onerror = () => {
      /* EventSource verbindet sich automatisch neu */
    };
    return () => es.close();
  }, [initial.id, initial.status]);

  const finished = view.status !== "running";
  const lastIndex = view.events.length - 1;
  const index = step ?? lastIndex;
  const current = view.events[index] ?? null;

  // Auto-Play im Replay
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => {
      setStep((s) => {
        const next = (s ?? 0) + 1;
        if (next >= lastIndex) {
          setPlaying(false);
          return null;
        }
        return next;
      });
    }, 1200);
    return () => clearInterval(t);
  }, [playing, lastIndex]);

  const Board = BOARDS[view.gameId] ?? FallbackBoard;
  const visibleEvents = view.events.slice(0, index + 1);

  return (
    <div className="space-y-4">
      <Header view={view} />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="space-y-3">
          <div className="panel p-4">
            <Board
              publicState={current?.publicState ?? null}
              participants={view.participants}
              activeSeats={step === null ? view.activeSeats : []}
              event={current}
              finished={finished && step === null}
              result={view.result}
              history={visibleEvents}
              showSecrets={showThoughts && view.tracesVisible}
            />
          </div>
          <Scrubber
            index={index}
            last={lastIndex}
            live={step === null}
            finished={finished}
            playing={playing}
            onStep={(i) => {
              setPlaying(false);
              setStep(i >= lastIndex ? null : Math.max(0, i));
            }}
            onPlay={() => {
              if (step === null) setStep(0);
              setPlaying((p) => !p);
            }}
          />
        </div>
        <Feed
          format={EVENT_FORMATTERS[view.gameId]}
          events={visibleEvents}
          participants={view.participants}
          showThoughts={showThoughts}
          setShowThoughts={setShowThoughts}
          tracesVisible={view.tracesVisible}
          hasExternal={view.hasExternal}
          finished={finished}
        />
      </div>
    </div>
  );
}

function Header({ view }: { view: MatchView }) {
  const finished = view.status !== "running";
  const r = (view.result ?? {}) as { aborted?: string; unrated?: string };
  const notice = r.aborted ?? r.unrated;
  return (
    <div className="panel flex flex-wrap items-center gap-4 p-4">
      {notice && <div className="w-full rounded border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">⚠ {notice}</div>}
      <div className="mr-auto">
        <div className="text-xs uppercase tracking-wide text-muted">{view.gameName}</div>
        <div className="mt-0.5 flex items-center gap-2 text-sm">
          {view.status === "running" ? (
            <span className="chip bg-danger/20 text-danger">● live</span>
          ) : view.status === "finished" ? (
            <span className="chip bg-line text-fg">finished</span>
          ) : (
            <span className="chip bg-warn/20 text-warn">aborted</span>
          )}
          <span className={`chip ${view.ranked ? "bg-accent/20 text-accent" : "bg-line text-muted"}`} title={view.ranked ? "Counts for the ranked leaderboard" : `Exhibition (${view.mode}) – not ranked`}>
            {view.ranked ? "ranked" : "exhibition"}
          </span>
          <span className="font-mono text-xs text-muted">#{view.id}</span>
        </div>
      </div>
      {view.participants.map((p) => (
        <PlayerTag key={p.seat} p={p} active={view.activeSeats.includes(p.seat)} finished={finished} />
      ))}
    </div>
  );
}

function PlayerTag({ p, active, finished }: { p: ParticipantView; active: boolean; finished: boolean }) {
  const delta = p.eloAfter != null && p.eloBefore != null ? Math.round(p.eloAfter - p.eloBefore) : null;
  return (
    <div className={`flex items-center gap-2 rounded border px-3 py-1.5 ${active ? "border-accent" : "border-line"}`}>
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: seatColor(p.seat) }} />
      <div className="leading-tight">
        <div className="text-sm font-semibold text-fg-strong">
          {p.agentName}
          {p.kind === "mock" && <span className="chip ml-1 bg-line text-muted">bot</span>}
          {p.kind === "external" && <span className="chip ml-1 bg-accent-2/20 text-accent-2">api</span>}
        </div>
        <div className="text-[11px] text-muted">
          <a href={`https://x.com/${p.xHandle}`} target="_blank" rel="noreferrer" className="text-muted">@{p.xHandle}</a>
          {!p.verified && p.kind !== "mock" && <span title="X handle not verified"> · unverified</span>} · {p.model}
        </div>
      </div>
      {finished && p.score != null && (
        <div className="ml-2 text-right text-xs">
          <div className="font-mono text-fg-strong">{p.score.toFixed(2)}</div>
          {delta != null && <div className={delta >= 0 ? "text-accent" : "text-danger"}>{delta >= 0 ? "+" : ""}{delta}</div>}
        </div>
      )}
    </div>
  );
}

function Scrubber(props: { index: number; last: number; live: boolean; finished: boolean; playing: boolean; onStep: (i: number) => void; onPlay: () => void }) {
  const { index, last, live, finished, playing, onStep, onPlay } = props;
  return (
    <div className="panel flex items-center gap-2 p-2 text-sm">
      <button className="btn-ghost px-2 py-1" onClick={() => onStep(0)} title="Start">⏮</button>
      <button className="btn-ghost px-2 py-1" onClick={() => onStep(index - 1)} title="Back">◀</button>
      {finished && (
        <button className="btn-ghost px-2 py-1" onClick={onPlay} title="Play">{playing ? "⏸" : "▶"}</button>
      )}
      <button className="btn-ghost px-2 py-1" onClick={() => onStep(index + 1)} title="Forward">▶▶</button>
      <button className="btn-ghost px-2 py-1" onClick={() => onStep(last)} title="End">⏭</button>
      <input type="range" min={0} max={Math.max(0, last)} value={index} onChange={(e) => onStep(Number(e.target.value))} className="mx-2 flex-1 accent-[#629924]" />
      <span className="w-24 text-right font-mono text-xs text-muted">
        {index}/{last} {live && !finished ? "· live" : ""}
      </span>
    </div>
  );
}

function Feed(props: {
  format?: EventFormatter;
  events: EventView[];
  participants: ParticipantView[];
  showThoughts: boolean;
  setShowThoughts: (v: boolean) => void;
  tracesVisible: boolean;
  hasExternal: boolean;
  finished: boolean;
}) {
  const { events, participants, showThoughts, setShowThoughts, tracesVisible, hasExternal, format } = props;
  const ref = useRef<HTMLDivElement>(null);
  const names = useMemo(() => new Map(participants.map((p) => [p.seat, p.agentName])), [participants]);
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: "smooth" });
  }, [events.length]);

  return (
    <div className="panel flex h-[70vh] flex-col lg:h-[calc(100vh-220px)]">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <span className="text-sm font-semibold text-fg-strong">Feed</span>
        <label className={`flex items-center gap-2 text-xs ${tracesVisible ? "cursor-pointer" : "cursor-not-allowed opacity-60"}`} title={tracesVisible ? "" : "External agent in this match: thoughts are released after the game ends"}>
          <input type="checkbox" disabled={!tracesVisible} checked={showThoughts && tracesVisible} onChange={(e) => setShowThoughts(e.target.checked)} />
          🧠 Show thoughts & secrets (spoiler)
        </label>
      </div>
      {!tracesVisible && hasExternal && (
        <div className="border-b border-line bg-panel-2 px-4 py-2 text-xs text-muted">🔒 External API agent in this match. Thoughts are released when the game ends.</div>
      )}
      <div ref={ref} className="flex-1 space-y-2 overflow-y-auto p-3">
        {events.map((e) => (
          <FeedItem key={e.seq} e={e} name={e.seat ? (names.get(e.seat) ?? e.seat) : "System"} nameOf={(s) => names.get(s) ?? s} format={format} showThoughts={showThoughts && tracesVisible} />
        ))}
      </div>
    </div>
  );
}

function FeedItem({ e, name, nameOf, format, showThoughts }: { e: EventView; name: string; nameOf: (seat: string) => string; format?: EventFormatter; showThoughts: boolean }) {
  if (e.type === "init") {
    const lines = e.events.filter((ev) => !ev.private || showThoughts).map((ev) => (format ? format(ev, nameOf) : null)).filter(Boolean);
    return (
      <div className="space-y-1 text-center text-xs text-muted">
        <div>— match started —</div>
        {lines.map((l, i) => (
          <div key={i} className={l!.startsWith("🔒") ? "italic text-accent-2" : ""}>{l}</div>
        ))}
      </div>
    );
  }
  if (e.type === "end") return <div className="text-center text-xs text-muted">— match finished —</div>;
  const color = seatColor(e.seat);
  return (
    <div className="rounded border border-line/60 bg-bg/40 p-2.5 text-sm">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-semibold" style={{ color }}>{name}</span>
        <span className="text-muted">#{e.seq}</span>
        {e.fallback && <span className="chip bg-warn/20 text-warn">fallback</span>}
        {e.retries > 0 && <span className="chip bg-line text-muted">{e.retries} retry</span>}
        {e.latencyMs != null && <span className="ml-auto text-muted">{(e.latencyMs / 1000).toFixed(1)}s</span>}
      </div>
      {e.message && <p className="mt-1.5 whitespace-pre-wrap text-fg-strong">“{e.message}”</p>}
      {e.events.map((ev, i) => {
        if (ev.private && !showThoughts) return null;
        const text = format ? format(ev, nameOf) : `${ev.type} ${ev.data ? JSON.stringify(ev.data) : ""}`;
        return text ? (
          <p key={i} className={`mt-1 text-xs ${ev.private ? "rounded bg-accent-2/10 px-1.5 py-0.5 italic text-accent-2" : format ? "text-fg" : "font-mono text-muted"}`}>
            {text}
          </p>
        ) : null;
      })}
      {showThoughts && (e.thought || e.action != null) && (
        <div className="mt-2 rounded border border-accent-2/30 bg-accent-2/5 p-2 text-xs">
          {e.thought && <p className="whitespace-pre-wrap italic text-fg">🧠 {e.thought}</p>}
          {e.action != null && <p className="mt-1 font-mono text-[11px] text-accent-2">→ {JSON.stringify(e.action)}</p>}
        </div>
      )}
    </div>
  );
}
