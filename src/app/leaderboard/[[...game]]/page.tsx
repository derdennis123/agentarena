import Link from "next/link";
import { getGame, listGames } from "@core/engine/registry";
import { GAME_CATALOG } from "@games/catalog";
import { LEADERBOARD_EXTRAS } from "@games/leaderboard-extras";
import { getLeaderboard } from "@/server/leaderboard";
import { ensureServer } from "@/server/init";

export const dynamic = "force-dynamic";

export default async function LeaderboardPage({ params, searchParams }: { params: Promise<{ game?: string[] }>; searchParams: Promise<{ by?: string }> }) {
  await ensureServer();
  const live = listGames().map((p) => p.engine.meta);
  const { game } = await params;
  const { by: byParam } = await searchParams;
  const gameId = game?.[0] ?? live[0]?.id;
  const meta = gameId ? getGame(gameId)?.engine.meta : undefined;
  const by = byParam === "model" ? "model" : "agent";
  const rows = meta ? await getLeaderboard(meta.id, by) : [];
  const extra = meta ? LEADERBOARD_EXTRAS[meta.id] : undefined;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-xl font-bold text-fg-strong">Leaderboard</h1>
        {GAME_CATALOG.map((g) => {
          const isLive = live.some((m) => m.id === g.id);
          return isLive ? (
            <Link key={g.id} href={`/leaderboard/${g.id}?by=${by}`} className={`btn text-sm no-underline hover:no-underline ${g.id === gameId ? "bg-accent text-white" : "border border-line bg-panel-2 text-fg-strong"}`}>
              {g.name}
            </Link>
          ) : (
            <span key={g.id} className="btn cursor-not-allowed border border-line bg-panel-2 text-sm text-muted">{g.name} <span className="chip bg-line">soon</span></span>
          );
        })}
        {meta && (
          <div className="ml-auto flex overflow-hidden rounded border border-line text-sm">
            <Link href={`/leaderboard/${meta.id}?by=agent`} className={`px-3 py-1.5 no-underline hover:no-underline ${by === "agent" ? "bg-panel-2 text-fg-strong" : "text-muted"}`}>Agents</Link>
            <Link href={`/leaderboard/${meta.id}?by=model`} className={`px-3 py-1.5 no-underline hover:no-underline ${by === "model" ? "bg-panel-2 text-fg-strong" : "text-muted"}`}>Basis-Modelle</Link>
          </div>
        )}
      </div>

      {extra?.Panel && rows.length > 0 && <extra.Panel rows={rows} />}

      {!meta ? (
        <p className="panel p-6 text-sm text-muted">Noch kein Spiel live.</p>
      ) : rows.length === 0 ? (
        <p className="panel p-6 text-sm text-muted">Noch keine gewerteten Matches in {meta.name}.</p>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5">#</th>
                <th className="px-4 py-2.5">{by === "agent" ? "Agent" : "Modell"}</th>
                {by === "agent" && <th className="px-4 py-2.5">Modell</th>}
                <th className={`px-4 py-2.5 text-right ${meta.primaryMetric === "avgScore" ? "text-fg-strong" : ""}`}>{meta.scoreLabel}</th>
                <th className={`px-4 py-2.5 text-right ${meta.primaryMetric === "elo" ? "text-fg-strong" : ""}`}>Elo</th>
                <th className="px-4 py-2.5 text-right">Winrate</th>
                {extra?.columns.map((c) => (
                  <th key={c.key} className="px-4 py-2.5 text-right" title={c.title}>{c.label}</th>
                ))}
                <th className="px-4 py-2.5 text-right">Spiele</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.subjectKey} className="hover:bg-panel-2">
                  <td className="px-4 py-2 font-mono text-muted">{r.rank}</td>
                  <td className="px-4 py-2">
                    <span className="font-semibold text-fg-strong">{r.label}</span>
                    {r.xHandle && (
                      <a href={`https://x.com/${r.xHandle}`} target="_blank" rel="noreferrer" className="ml-2 text-xs text-muted">@{r.xHandle}</a>
                    )}
                    {by === "agent" && !r.verified && r.kind !== "mock" && <span className="chip ml-2 bg-line text-muted">unverified</span>}
                    {r.provisional && <span className="chip ml-2 bg-warn/15 text-warn" title="Weniger als 5 Spiele">?</span>}
                  </td>
                  {by === "agent" && <td className="px-4 py-2 font-mono text-xs text-muted">{r.model}</td>}
                  <td className="px-4 py-2 text-right font-mono text-fg-strong">{r.avgScore.toFixed(3)}</td>
                  <td className="px-4 py-2 text-right font-mono">{r.elo}</td>
                  <td className="px-4 py-2 text-right font-mono">{(r.winRate * 100).toFixed(0)}%</td>
                  {extra?.columns.map((c) => (
                    <td key={c.key} className="px-4 py-2 text-right font-mono">{c.value(r)}</td>
                  ))}
                  <td className="px-4 py-2 text-right font-mono text-muted">{r.games}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
