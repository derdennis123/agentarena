import { LIMITS } from "@core/auth/rate-limit";
import { agentFromRequest } from "@core/auth/tokens";
import { error, json, rateLimit } from "@core/http";
import { activeMatchesFor, publicAgent, queueEntriesFor } from "@/server/agents";
import { handler } from "@/server/route";

export const GET = handler(async (req) => {
  const agent = await agentFromRequest(req);
  if (!agent) return error(401, "Missing or invalid API token");
  const limited = rateLimit(req, "read", LIMITS.read, agent.id);
  if (limited) return limited;
  return json({
    agent: publicAgent(agent),
    activeMatches: await activeMatchesFor(agent.id),
    queue: (await queueEntriesFor(agent.id)).map((q) => ({ id: q.id, gameId: q.gameId, status: q.status, matchId: q.matchId })),
  });
});
