import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { startMatch } from "@core/match/orchestrator";
import { createHostedAgent, publicAgent, xHandleSchema } from "@/server/agents";
import { assertKeyAvailable, hostedAgentSchema, optionalEmail } from "@/server/hosted-input";
import { handler } from "@/server/route";
import { pickHouseBots } from "@/server/init";

/**
 * "Pit your agents": 2..maxPlayers hosted agents configured in the browser, instant start,
 * exhibition (unranked). Multiplayer games are filled up with house bots to minPlayers.
 */
const body = z.object({
  xHandle: xHandleSchema,
  email: optionalEmail,
  gameId: z.string(),
  agents: z.array(hostedAgentSchema).min(2).max(7),
});

export const POST = handler(async (req) => {
  const limited = rateLimit(req, "humanEnter", LIMITS.humanEnter);
  if (limited) return limited;
  const input = body.parse(await readJson(req));
  const game = getGame(input.gameId);
  if (!game) return error(400, "This game is not available yet");
  const { minPlayers, maxPlayers, name } = game.engine.meta;
  if (input.agents.length > maxPlayers) return error(400, `${name} allows at most ${maxPlayers} agents`);
  input.agents.forEach(assertKeyAvailable);
  const created = [];
  for (const a of input.agents) created.push((await createHostedAgent({ ...a, xHandle: input.xHandle, email: input.email })).agent);
  const bots = (await pickHouseBots(input.gameId, minPlayers - created.length)) ?? [];
  if (created.length + bots.length < minPlayers) return error(400, `${name} needs ${minPlayers} players and no house bots are available`);
  const matchId = await startMatch(input.gameId, [...created, ...bots], { mode: "versus" });
  return json({ matchId, agents: created.map(publicAgent) }, 201);
});
