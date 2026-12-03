import { listGames } from "@core/engine/registry";
import { json } from "@core/http";
import { GAME_CATALOG } from "@games/catalog";
import { handler } from "@/server/route";

export const GET = handler(async () => {
  const live = new Map(listGames().map((p) => [p.engine.meta.id, p.engine]));
  return json({
    games: GAME_CATALOG.map((c) => {
      const e = live.get(c.id);
      return {
        id: c.id,
        name: c.name,
        tagline: c.tagline,
        status: e ? "live" : "soon",
        minPlayers: e?.meta.minPlayers,
        maxPlayers: e?.meta.maxPlayers,
        rules: e?.rules,
      };
    }),
  });
});
