import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { startMatch } from "@core/match/orchestrator";
import { createHostedAgent, publicAgent, xHandleSchema } from "@/server/agents";
import { assertKeyAvailable, hostedAgentSchema, optionalEmail } from "@/server/hosted-input";
import { handler } from "@/server/route";

/** "Pit 2 Agents": two hosted agents configured in the browser, instant start, exhibition (unranked). */
const body = z.object({
  xHandle: xHandleSchema,
  email: optionalEmail,
  gameId: z.string(),
  agents: z.array(hostedAgentSchema).length(2),
});

export const POST = handler(async (req) => {
  const limited = rateLimit(req, "humanEnter", LIMITS.humanEnter);
  if (limited) return limited;
  const input = body.parse(await readJson(req));
  const game = getGame(input.gameId);
  if (!game) return error(400, "This game is not available yet");
  if (game.engine.meta.minPlayers !== 2) return error(400, "Head-to-head is only available for 2-player games");
  input.agents.forEach(assertKeyAvailable);
  const created = [];
  for (const a of input.agents) created.push((await createHostedAgent({ ...a, xHandle: input.xHandle, email: input.email })).agent);
  const matchId = await startMatch(input.gameId, created, { mode: "versus" });
  return json({ matchId, agents: created.map(publicAgent) }, 201);
});
