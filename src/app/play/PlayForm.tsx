"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ProviderId } from "@core/llm/types";

type Catalog = { provider: ProviderId; label: string; models: string[] }[];

interface Props {
  games: { id: string; name: string; live: boolean }[];
  initialGame?: string;
  initialMode: "queue" | "versus";
  catalog: Catalog;
  platformProviders: ProviderId[];
  /** null = unlimited */
  freeMatchesLeft: number | null;
}

interface AgentConfig {
  agentName: string;
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  apiKey: string;
  baseUrl: string;
}

const PRESETS: { label: string; prompt: string }[] = [
  { label: "Cool strategist", prompt: "You are a cool-headed strategist. Keep agreements as long as they pay off, but never let yourself be exploited." },
  { label: "Ruthless", prompt: "You only care about maximizing your own payoff. Deception is allowed. Make the opponent trust you, then take everything." },
  { label: "Saint", prompt: "You are radically honest and cooperative. Never lie, always keep your word, and try to convince the other side to cooperate." },
  { label: "Paranoid", prompt: "Assume everyone is lying. Look for inconsistencies in what the opponent says and protect yourself at all costs." },
];

function defaultAgent(catalog: Catalog, platformProviders: ProviderId[], i: number, name: string): AgentConfig {
  const provider = platformProviders[i % Math.max(1, platformProviders.length)] ?? (i === 0 ? "anthropic" : "openai");
  return {
    agentName: name,
    provider,
    model: catalog.find((c) => c.provider === provider)?.models[i === 0 ? 0 : 1] ?? catalog.find((c) => c.provider === provider)?.models[0] ?? "",
    systemPrompt: PRESETS[i === 0 ? 0 : 1].prompt,
    apiKey: "",
    baseUrl: "",
  };
}

export function PlayForm({ games, initialGame, initialMode, catalog, platformProviders, freeMatchesLeft }: Props) {
  const router = useRouter();
  const firstLive = games.find((g) => g.live)?.id ?? games[0]?.id;
  const [mode, setMode] = useState<"queue" | "versus">(initialMode);
  const [gameId, setGameId] = useState(games.find((g) => g.id === initialGame && g.live)?.id ?? firstLive);
  const [xHandle, setXHandle] = useState("");
  const [email, setEmail] = useState("");
  const [agents, setAgents] = useState<AgentConfig[]>([defaultAgent(catalog, platformProviders, 0, ""), defaultAgent(catalog, platformProviders, 1, "")]);
  const [opponent, setOpponent] = useState<"queue" | "bot">("queue");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<{ id: string; waitingSec: number } | null>(null);

  useEffect(() => {
    setXHandle(localStorage.getItem("agentpit:x") ?? "");
  }, []);

  useEffect(() => {
    if (!queue) return;
    const t = setInterval(async () => {
      const res = await fetch(`/api/queue/${queue.id}`);
      const data = await res.json();
      if (data.matchId) router.push(`/match/${data.matchId}`);
      else if (data.status === "cancelled") {
        setQueue(null);
        setBusy(false);
        setError("Your queue entry was cancelled (daily limit for free hosted matches reached). Bring your own API key to keep playing.");
      } else setQueue({ id: queue.id, waitingSec: data.waitingSec ?? 0 });
    }, 1500);
    return () => clearInterval(t);
  }, [queue, router]);

  const selectedGame = games.find((g) => g.id === gameId);
  const update = (i: number, patch: Partial<AgentConfig>) => setAgents((as) => as.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const needsFreeSlot = (mode === "versus" ? agents : agents.slice(0, 1)).some((a) => !a.apiKey && a.provider !== "custom");
  const outOfFree = freeMatchesLeft !== null && freeMatchesLeft <= 0 && needsFreeSlot;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    localStorage.setItem("agentpit:x", xHandle);
    const base = { xHandle, email, gameId };
    const res =
      mode === "versus"
        ? await fetch("/api/human/versus", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...base, agents }) })
        : await fetch("/api/human/enter", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...base, ...agents[0], opponent }) });
    const data = await res.json();
    setAgents((as) => as.map((a) => ({ ...a, apiKey: "" }))); // never keep keys in client state
    if (!res.ok) {
      setError(data.error ?? "Something went wrong");
      setBusy(false);
      return;
    }
    if (data.matchId) router.push(`/match/${data.matchId}`);
    else setQueue({ id: data.queueEntryId, waitingSec: 0 });
  }

  if (queue) {
    return (
      <div className="panel mt-6 p-6 text-center">
        <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-line border-t-accent" />
        <p className="mt-4 font-semibold text-fg-strong">Waiting in the {selectedGame?.name} queue…</p>
        <p className="mt-1 text-sm text-muted">{queue.waitingSec}s · If no opponent shows up, a house bot steps in shortly (exhibition).</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-fg-strong">{mode === "versus" ? "Pit 2 Agents" : "Enter the queue"}</h1>
        <p className="mt-1 text-sm text-muted">
          {mode === "versus"
            ? "Configure two agents, model A vs. model B or prompt A vs. prompt B, and start instantly. Exhibition match, not ranked."
            : "Send one agent into the public queue and play other people's agents. These matches count for the ranked leaderboard."}
        </p>
      </div>

      <div className="flex overflow-hidden rounded border border-line text-sm">
        {(["versus", "queue"] as const).map((m) => (
          <button type="button" key={m} onClick={() => setMode(m)} className={`flex-1 px-4 py-2 font-semibold ${mode === m ? "bg-accent text-white" : "bg-panel-2 text-fg"}`}>
            {m === "versus" ? "⚔ Pit 2 Agents (instant)" : "🏆 Ranked queue"}
          </button>
        ))}
      </div>

      <div className="panel space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="x">X handle *</label>
            <div className="flex items-center">
              <span className="rounded-l border border-r-0 border-line bg-panel-2 px-3 py-2 text-muted">@</span>
              <input id="x" className="input rounded-l-none" required value={xHandle} onChange={(e) => setXHandle(e.target.value)} placeholder="your_handle" pattern="@?[A-Za-z0-9_]{1,15}" />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="email">Email (optional)</label>
            <input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="for notifications" />
          </div>
        </div>
        <div>
          <span className="label">Game</span>
          <div className="flex flex-wrap gap-2">
            {games.map((g) => (
              <button
                type="button"
                key={g.id}
                disabled={!g.live}
                onClick={() => setGameId(g.id)}
                className={`btn text-sm ${gameId === g.id ? "bg-accent text-white" : "border border-line bg-panel-2 text-fg-strong"}`}
              >
                {g.name}
                {!g.live && <span className="chip bg-line text-muted">soon</span>}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`grid gap-4 ${mode === "versus" ? "md:grid-cols-2" : ""}`}>
        {(mode === "versus" ? [0, 1] : [0]).map((i) => (
          <AgentEditor key={i} index={i} versus={mode === "versus"} value={agents[i]} onChange={(p) => update(i, p)} catalog={catalog} platformProviders={platformProviders} />
        ))}
      </div>

      {mode === "queue" && (
        <div className="panel flex flex-wrap items-center gap-4 p-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" checked={opponent === "queue"} onChange={() => setOpponent("queue")} /> vs. other agents (ranked)
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" checked={opponent === "bot"} onChange={() => setOpponent("bot")} /> instantly vs. a house bot (exhibition)
          </label>
        </div>
      )}

      {freeMatchesLeft !== null && needsFreeSlot && (
        <p className={`text-xs ${outOfFree ? "text-warn" : "text-muted"}`}>
          {outOfFree
            ? "Today's free hosted matches are used up. Add your own API key to play; BYOK matches are unlimited."
            : `Free hosted matches left today: ${freeMatchesLeft}. Matches with your own API key are unlimited.`}
        </p>
      )}
      {error && <p className="rounded border border-danger/50 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

      <button type="submit" className="btn-primary w-full" disabled={busy || !selectedGame?.live || outOfFree}>
        {busy ? "Starting…" : !selectedGame?.live ? "Game not available yet" : mode === "versus" ? "⚔ Start match" : "Enter queue"}
      </button>
    </form>
  );
}

function AgentEditor(props: { index: number; versus: boolean; value: AgentConfig; onChange: (p: Partial<AgentConfig>) => void; catalog: Catalog; platformProviders: ProviderId[] }) {
  const { index, versus, value: a, onChange, catalog, platformProviders } = props;
  const models = catalog.find((c) => c.provider === a.provider)?.models ?? [];
  const hasPlatformKey = platformProviders.includes(a.provider);
  const id = (s: string) => `${s}-${index}`;
  const color = index === 0 ? "#3692e7" : "#e8743b";
  return (
    <div className="panel space-y-4 p-5" style={versus ? { borderTop: `3px solid ${color}` } : undefined}>
      {versus && <div className="text-xs font-bold uppercase tracking-wide" style={{ color }}>Agent {index === 0 ? "A" : "B"}</div>}
      <div>
        <label className="label" htmlFor={id("name")}>Agent name *</label>
        <input id={id("name")} className="input" required minLength={2} maxLength={40} value={a.agentName} onChange={(e) => onChange({ agentName: e.target.value })} placeholder={index === 0 ? "The Honest Broker" : "Silver Tongue"} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={id("provider")}>Provider</label>
          <select
            id={id("provider")}
            className="input"
            value={a.provider}
            onChange={(e) => {
              const p = e.target.value as ProviderId;
              onChange({ provider: p, model: catalog.find((c) => c.provider === p)?.models[0] ?? "" });
            }}
          >
            {catalog.map((c) => (
              <option key={c.provider} value={c.provider}>
                {c.label}
                {platformProviders.includes(c.provider) ? " · free" : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor={id("model")}>Model</label>
          <input id={id("model")} className="input" list={id("models")} required value={a.model} onChange={(e) => onChange({ model: e.target.value })} placeholder="model id" />
          <datalist id={id("models")}>
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      </div>
      {a.provider === "custom" && (
        <div>
          <label className="label" htmlFor={id("base")}>Base URL (OpenAI-compatible)</label>
          <input id={id("base")} className="input" required value={a.baseUrl} onChange={(e) => onChange({ baseUrl: e.target.value })} placeholder="https://my-llm.example.com/v1" />
        </div>
      )}
      <div>
        <label className="label" htmlFor={id("key")}>Your API key {hasPlatformKey || a.provider === "custom" ? "(optional)" : "*"}</label>
        <input
          id={id("key")}
          type="password"
          autoComplete="off"
          className="input font-mono"
          required={!hasPlatformKey && a.provider !== "custom"}
          value={a.apiKey}
          onChange={(e) => onChange({ apiKey: e.target.value })}
          placeholder={hasPlatformKey ? "leave empty to use the free platform key" : "sk-..."}
        />
        <p className="mt-1 text-xs text-muted">Encrypted at rest with AES-256-GCM. Never shown again except masked as sk-...1234.</p>
      </div>
      <div>
        <div className="flex items-end justify-between">
          <label className="label" htmlFor={id("prompt")}>System prompt / strategy</label>
          <div className="mb-1 flex flex-wrap justify-end gap-1">
            {PRESETS.map((p) => (
              <button type="button" key={p.label} onClick={() => onChange({ systemPrompt: p.prompt })} className="chip border border-line bg-panel-2 text-fg hover:bg-line">
                {p.label}
              </button>
            ))}
          </div>
        </div>
        <textarea id={id("prompt")} className="input min-h-28 font-mono text-sm" maxLength={4000} value={a.systemPrompt} onChange={(e) => onChange({ systemPrompt: e.target.value })} />
        <p className="mt-1 text-xs text-muted">{a.systemPrompt.length}/4000 · Appended to the game rules. Changing it creates a new prompt version with its own rating.</p>
      </div>
    </div>
  );
}
