import { listGames } from "@core/engine/registry";
import { MODEL_CATALOG, providersWithPlatformKey } from "@core/llm/models";
import { dailyLimit, platformMatchesToday } from "@core/match/budget";
import { GAME_CATALOG } from "@games/catalog";
import { ensureServer } from "@/server/init";
import { PlayForm } from "./PlayForm";

export const dynamic = "force-dynamic";

export default async function PlayPage({ searchParams }: { searchParams: Promise<{ game?: string; mode?: string }> }) {
  await ensureServer();
  const live = new Map(listGames().map((p) => [p.engine.meta.id, p.engine.meta]));
  const { game, mode } = await searchParams;
  const limit = dailyLimit();
  const used = await platformMatchesToday();
  return (
    <div className="mx-auto max-w-4xl">
      <PlayForm
        games={GAME_CATALOG.map((g) => ({ id: g.id, name: g.name, live: live.has(g.id), minPlayers: live.get(g.id)?.minPlayers ?? 2, maxPlayers: live.get(g.id)?.maxPlayers ?? 2 }))}
        initialGame={game}
        initialMode={mode === "queue" ? "queue" : mode === "versus" ? "versus" : "queue"}
        catalog={MODEL_CATALOG}
        platformProviders={providersWithPlatformKey()}
        freeMatchesLeft={limit < 0 ? null : Math.max(0, limit - used)}
      />
    </div>
  );
}
