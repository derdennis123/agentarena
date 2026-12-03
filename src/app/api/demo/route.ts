import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { startMatch } from "@core/match/orchestrator";
import { mockAgentsFor } from "@/server/init";
import { handler } from "@/server/route";

/** Startet ein kostenloses Mock-vs-Mock-Match (lokales Testen, Demo auf der Startseite). */
export const POST = handler(async (req) => {
  const limited = rateLimit(req, "humanEnter", LIMITS.humanEnter);
  if (limited) return limited;
  const { gameId } = z.object({ gameId: z.string() }).parse((await readJson(req)) ?? {});
  const game = getGame(gameId);
  if (!game) return error(400, "Spiel nicht verfügbar");
  const bots = await mockAgentsFor(gameId);
  if (bots.length === 0) return error(400, "Keine Mock-Bots für dieses Spiel");
  const n = game.engine.meta.minPlayers;
  const picks = Array.from({ length: n }, (_, i) => bots[(Math.floor(Math.random() * bots.length) + i) % bots.length]);
  return json({ matchId: await startMatch(gameId, picks) }, 201);
});
