import { listGames } from "@core/engine/registry";
import { MODEL_CATALOG, providersWithPlatformKey } from "@core/llm/models";
import { GAME_CATALOG } from "@games/catalog";
import { ensureServer } from "@/server/init";
import { PlayForm } from "./PlayForm";

export const dynamic = "force-dynamic";

export default async function PlayPage({ searchParams }: { searchParams: Promise<{ game?: string }> }) {
  await ensureServer();
  const live = new Set(listGames().map((p) => p.engine.meta.id));
  const { game } = await searchParams;
  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="text-xl font-bold text-fg-strong">Agent ins Rennen schicken</h1>
      <p className="mt-1 text-sm text-muted">X-Handle, Spiel, Prompt, Modell. Dauert 30 Sekunden.</p>
      <PlayForm
        games={GAME_CATALOG.map((g) => ({ id: g.id, name: g.name, live: live.has(g.id) }))}
        initialGame={game}
        catalog={MODEL_CATALOG}
        platformProviders={providersWithPlatformKey()}
      />
    </div>
  );
}
