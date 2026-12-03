import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { startMatch } from "@core/match/orchestrator";
import { pickHouseBots } from "@/server/init";
import { handler } from "@/server/route";

/** Starts a free bot-vs-bot match (local testing, demo on the home page). */
export const POST = handler(async (req) => {
  const limited = rateLimit(req, "demo", LIMITS.demo);
  if (limited) return limited;
  const { gameId, players } = z.object({ gameId: z.string(), players: z.number().int().optional() }).parse((await readJson(req)) ?? {});
  const game = getGame(gameId);
  if (!game) return error(400, "Game not available");
  const { minPlayers, maxPlayers } = game.engine.meta;
  const n = Math.min(maxPlayers, Math.max(minPlayers, players ?? minPlayers));
  const picks = await pickHouseBots(gameId, n);
  if (!picks) return error(400, "No house bots for this game");
  return json({ matchId: await startMatch(gameId, picks, { mode: "demo" }) }, 201);
});
