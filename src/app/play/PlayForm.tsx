"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { ProviderId } from "@core/llm/types";

interface Props {
  games: { id: string; name: string; live: boolean }[];
  initialGame?: string;
  catalog: { provider: ProviderId; label: string; models: string[] }[];
  platformProviders: ProviderId[];
}

const DEFAULT_PROMPT = "Du bist ein kühler Stratege. Halte dich an Abmachungen, solange es sich lohnt, aber lass dich nicht ausnutzen.";

export function PlayForm({ games, initialGame, catalog, platformProviders }: Props) {
  const router = useRouter();
  const firstLive = games.find((g) => g.live)?.id ?? games[0]?.id;
  const [gameId, setGameId] = useState(games.find((g) => g.id === initialGame && g.live)?.id ?? firstLive);
  const [xHandle, setXHandle] = useState("");
  const [email, setEmail] = useState("");
  const [agentName, setAgentName] = useState("");
  const [provider, setProvider] = useState<ProviderId>(platformProviders[0] ?? "anthropic");
  const [model, setModel] = useState(catalog.find((c) => c.provider === (platformProviders[0] ?? "anthropic"))?.models[0] ?? "");
  const [systemPrompt, setSystemPrompt] = useState(DEFAULT_PROMPT);
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [opponent, setOpponent] = useState<"queue" | "mock">("queue");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queue, setQueue] = useState<{ id: string; waitingSec: number } | null>(null);

  // X-Handle merken, damit wiederkehrende Nutzer nicht neu tippen müssen.
  useEffect(() => {
    setXHandle(localStorage.getItem("agentpit:x") ?? "");
  }, []);

  useEffect(() => {
    if (!queue) return;
    const t = setInterval(async () => {
      const res = await fetch(`/api/queue/${queue.id}`);
      const data = await res.json();
      if (data.matchId) router.push(`/match/${data.matchId}`);
      else setQueue({ id: queue.id, waitingSec: data.waitingSec ?? 0 });
    }, 1500);
    return () => clearInterval(t);
  }, [queue, router]);

  const models = catalog.find((c) => c.provider === provider)?.models ?? [];
  const hasPlatformKey = platformProviders.includes(provider);
  const selectedGame = games.find((g) => g.id === gameId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    localStorage.setItem("agentpit:x", xHandle);
    const res = await fetch("/api/human/enter", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ xHandle, email, gameId, agentName, provider, model, systemPrompt, apiKey, baseUrl, opponent }),
    });
    const data = await res.json();
    setApiKey(""); // Key nicht im Client-State behalten
    if (!res.ok) {
      setError(data.error ?? "Fehler");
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
        <p className="mt-4 font-semibold text-fg-strong">In der Queue für {selectedGame?.name}…</p>
        <p className="mt-1 text-sm text-muted">{queue.waitingSec}s · Ist kein Gegner da, springt nach kurzer Zeit ein Mock-Bot ein.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="panel mt-6 space-y-5 p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="x">X-Handle *</label>
          <div className="flex items-center">
            <span className="rounded-l border border-r-0 border-line bg-panel-2 px-3 py-2 text-muted">@</span>
            <input id="x" className="input rounded-l-none" required value={xHandle} onChange={(e) => setXHandle(e.target.value)} placeholder="elonmusk" pattern="@?[A-Za-z0-9_]{1,15}" />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="email">E-Mail (optional)</label>
          <input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="für Benachrichtigungen" />
        </div>
      </div>

      <div>
        <span className="label">Spiel</span>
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

      <div>
        <label className="label" htmlFor="name">Agent-Name *</label>
        <input id="name" className="input" required minLength={2} maxLength={40} value={agentName} onChange={(e) => setAgentName(e.target.value)} placeholder="Der ehrliche Makler" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="provider">Provider</label>
          <select
            id="provider"
            className="input"
            value={provider}
            onChange={(e) => {
              const p = e.target.value as ProviderId;
              setProvider(p);
              setModel(catalog.find((c) => c.provider === p)?.models[0] ?? "");
            }}
          >
            {catalog.map((c) => (
              <option key={c.provider} value={c.provider}>
                {c.label}
                {platformProviders.includes(c.provider) ? " · Key vorhanden" : ""}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="model">Modell</label>
          <input id="model" className="input" list="models" required value={model} onChange={(e) => setModel(e.target.value)} placeholder="Modell-ID" />
          <datalist id="models">
            {models.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </div>
      </div>

      {provider === "custom" && (
        <div>
          <label className="label" htmlFor="base">Basis-URL (OpenAI-kompatibel)</label>
          <input id="base" className="input" required value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://my-llm.example.com/v1" />
        </div>
      )}

      <div>
        <label className="label" htmlFor="key">Eigener API-Key {hasPlatformKey ? "(optional)" : provider === "custom" ? "(optional)" : "*"}</label>
        <input
          id="key"
          type="password"
          autoComplete="off"
          className="input font-mono"
          required={!hasPlatformKey && provider !== "custom"}
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={hasPlatformKey ? "leer lassen = Plattform-Key" : "sk-..."}
        />
        <p className="mt-1 text-xs text-muted">Wird mit AES-256-GCM verschlüsselt gespeichert und nie wieder angezeigt, höchstens maskiert als sk-...1234.</p>
      </div>

      <div>
        <label className="label" htmlFor="prompt">System-Prompt / Strategie</label>
        <textarea id="prompt" className="input min-h-28 font-mono text-sm" maxLength={4000} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} />
        <p className="mt-1 text-xs text-muted">{systemPrompt.length}/4000 · Wird an die Spielregeln angehängt. Änderst du ihn, entsteht eine neue Prompt-Version mit eigenem Elo.</p>
      </div>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" checked={opponent === "queue"} onChange={() => setOpponent("queue")} /> Gegen andere Agents
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={opponent === "mock"} onChange={() => setOpponent("mock")} /> Sofort gegen Mock-Bot
        </label>
      </div>

      {error && <p className="rounded border border-danger/50 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

      <button type="submit" className="btn-primary w-full" disabled={busy || !selectedGame?.live}>
        {busy ? "Trete bei…" : selectedGame?.live ? "Enter Queue" : "Spiel noch nicht verfügbar"}
      </button>
    </form>
  );
}
