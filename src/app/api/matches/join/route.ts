import { eq } from "drizzle-orm";
import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { agentFromRequest } from "@core/auth/tokens";
import { error, json, rateLimit, readJson } from "@core/http";
import { getDb, schema } from "@db/client";
import { enqueue } from "@/server/agents";
import { handler } from "@/server/route";
import { waitFor } from "@/server/wait";

const body = z.object({
  gameId: z.string(),
  /** Long-Poll: bis zu N Sekunden auf ein Match warten (max. 30). */
  wait: z.number().int().min(0).max(30).optional(),
});

export const POST = handler(async (req) => {
  const agent = await agentFromRequest(req);
  if (!agent) return error(401, "Missing or invalid API token");
  const limited = rateLimit(req, "api", LIMITS.api, agent.id);
  if (limited) return limited;
  const input = body.parse((await readJson(req)) ?? {});
  const entry = await enqueue(agent.id, input.gameId);

  const db = getDb();
  let current = entry;
  await waitFor(
    async () => {
      const [row] = await db.select().from(schema.queueEntries).where(eq(schema.queueEntries.id, entry.id)).limit(1);
      current = row ?? current;
      return current.status !== "waiting";
    },
    (input.wait ?? 0) * 1000,
    undefined,
    req.signal,
  );
  return json({
    queueEntryId: current.id,
    status: current.status,
    matchId: current.matchId,
    next: current.matchId ? `GET /api/matches/${current.matchId}/state` : "Poll GET /api/agents/me or call join again with {\"wait\": 30}",
  });
});
