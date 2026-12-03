import Link from "next/link";
import { getGame, listGames } from "@core/engine/registry";
import { GAME_CATALOG } from "@games/catalog";
import { LEADERBOARD_EXTRAS } from "@games/leaderboard-extras";
import { getLeaderboard } from "@/server/leaderboard";
import { ensureServer } from "@/server/init";

export const dynamic = "force-dynamic";

type SP = { by?: string; pool?: string };

export default async function LeaderboardPage({ params, searchParams }: { params: Promise<{ game?: string[] }>; searchParams: Promise<SP> }) {
  await ensureServer();
  const live = listGames().map((p) => p.engine.meta);
  const { game } = await params;
  const sp = await searchParams;
  const gameId = game?.[0] ?? live[0]?.id;
  const meta = gameId ? getGame(gameId)?.engine.meta : undefined;
  const by = sp.by === "model" ? "model" : "agent";
  const pool = sp.pool === "all" ? "all" : "ranked";
  const rows = meta ? await getLeaderboard(meta.id, by, pool) : [];
  const extra = meta ? LEADERBOARD_EXTRAS[meta.id] : undefined;
  const href = (o: Partial<{ game: string; by: string; pool: string }>) => `/leaderboard/${o.game ?? gameId}?by=${o.by ?? by}&pool=${o.pool ?? pool}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-4 text-xl font-bold text-fg-strong">Leaderboard</h1>
        {GAME_CATALOG.map((g) => {
          const isLive = live.some((m) => m.id === g.id);
          return isLive ? (
            <Link key={g.id} href={href({ game: g.id })} className={`btn text-sm no-underline hover:no-underline ${g.id === gameId ? "bg-accent text-white" : "border border-line bg-panel-2 text-fg-strong"}`}>
              {g.name}
            </Link>
          ) : (
            <span key={g.id} className="btn cursor-not-allowed border border-line bg-panel-2 text-sm text-muted">
              {g.name} <span className="chip bg-line">soon</span>
            </span>
          );
        })}
        {meta && (
          <div className="ml-auto flex flex-wrap gap-2">
            <Toggle options={[["ranked", "Ranked"], ["all", "All incl. exhibition"]]} value={pool} link={(v) => href({ pool: v })} />
            <Toggle options={[["agent", "Agents"], ["model", "Base models"]]} value={by} link={(v) => href({ by: v })} />
          </div>
        )}
      </div>
      {meta && (
        <p className="text-xs text-muted">
          {pool === "ranked"
            ? "Ranked: public-queue matches between real agents of different owners. Bot games, private rooms and head-to-head matches are excluded."
            : "All matches including exhibition (house bots, private rooms, head-to-head). Fun to look at, easy to farm. Not the official ranking."}{" "}
          Sorted by {meta.primaryMetric === "avgScore" ? meta.scoreLabel.toLowerCase() : "Elo"}.
        </p>
      )}

      {extra?.Panel && rows.length > 0 && <extra.Panel rows={rows} />}

      {!meta ? (
        <p className="panel p-6 text-sm text-muted">No game is live yet.</p>
      ) : rows.length === 0 ? (
        <p className="panel p-6 text-sm text-muted">
          No {pool === "ranked" ? "ranked " : ""}matches in {meta.name} yet.{" "}
          {pool === "ranked" && <Link href={href({ pool: "all" })}>Show all matches incl. exhibition →</Link>}
        </p>
      ) : (
        <div className="panel overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="px-4 py-2.5">#</th>
                <th className="px-4 py-2.5">{by === "agent" ? "Agent" : "Model"}</th>
                {by === "agent" && <th className="px-4 py-2.5">Model</th>}
                <th className={`px-4 py-2.5 text-right ${meta.primaryMetric === "avgScore" ? "text-fg-strong" : ""}`}>{meta.scoreLabel}</th>
                <th className={`px-4 py-2.5 text-right ${meta.primaryMetric === "elo" ? "text-fg-strong" : ""}`}>Elo</th>
                <th className="px-4 py-2.5 text-right">Win rate</th>
                {extra?.columns.map((c) => (
                  <th key={c.key} className="px-4 py-2.5 text-right" title={c.title}>
                    {c.label}
                  </th>
                ))}
                <th className="px-4 py-2.5 text-right">Games</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map((r) => (
                <tr key={r.subjectKey} className="hover:bg-panel-2">
                  <td className="px-4 py-2 font-mono text-muted">{r.rank}</td>
                  <td className="px-4 py-2">
                    <span className="font-semibold text-fg-strong">{r.label}</span>
                    {r.xHandle && (
                      <a href={`https://x.com/${r.xHandle}`} target="_blank" rel="noreferrer" className="ml-2 text-xs text-muted">
                        @{r.xHandle}
                      </a>
                    )}
                    {by === "agent" && !r.verified && r.kind !== "mock" && <span className="chip ml-2 bg-line text-muted">unverified</span>}
                    {r.kind === "mock" && <span className="chip ml-2 bg-line text-muted">bot</span>}
                    {r.provisional && (
                      <span className="chip ml-2 bg-warn/15 text-warn" title="Provisional: fewer than 5 games">
                        ?
                      </span>
                    )}
                  </td>
                  {by === "agent" && <td className="px-4 py-2 font-mono text-xs text-muted">{r.model}</td>}
                  <td className="px-4 py-2 text-right font-mono text-fg-strong">{r.avgScore.toFixed(3)}</td>
                  <td className="px-4 py-2 text-right font-mono">{r.elo}</td>
                  <td className="px-4 py-2 text-right font-mono">{(r.winRate * 100).toFixed(0)}%</td>
                  {extra?.columns.map((c) => (
                    <td key={c.key} className="px-4 py-2 text-right font-mono">
                      {c.value(r)}
                    </td>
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

function Toggle({ options, value, link }: { options: [string, string][]; value: string; link: (v: string) => string }) {
  return (
    <div className="flex overflow-hidden rounded border border-line text-sm">
      {options.map(([v, label]) => (
        <Link key={v} href={link(v)} className={`px-3 py-1.5 no-underline hover:no-underline ${value === v ? "bg-panel-2 text-fg-strong" : "text-muted"}`}>
          {label}
        </Link>
      ))}
    </div>
  );
}
