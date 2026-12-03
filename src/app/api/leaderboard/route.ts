import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit } from "@core/http";
import { getGame } from "@core/engine/registry";
import { getLeaderboard } from "@/server/leaderboard";
import { handler } from "@/server/route";

export const GET = handler(async (req) => {
  const limited = rateLimit(req, "read", LIMITS.read);
  if (limited) return limited;
  const sp = new URL(req.url).searchParams;
  const gameId = sp.get("game") ?? "";
  if (!getGame(gameId)) return error(400, "Unknown game");
  const by = sp.get("by") === "model" ? "model" : "agent";
  const pool = sp.get("pool") === "all" ? "all" : "ranked";
  return json({ gameId, by, pool, rows: await getLeaderboard(gameId, by, pool) });
});
