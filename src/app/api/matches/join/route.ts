import { eq } from "drizzle-orm";
import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { agentFromRequest } from "@core/auth/tokens";
import { error, json, rateLimit, readJson } from "@core/http";
import { getDb, schema } from "@db/client";
import { enqueue, roomIdSchema } from "@/server/agents";
import { handler } from "@/server/route";
import { waitFor } from "@/server/wait";

const body = z.object({
  gameId: z.string(),
  /** Long-poll: wait up to N seconds for a match (max 30). */
  wait: z.number().int().min(0).max(30).optional(),
  /** Private lobby: only agents with the same roomId are matched (exhibition, unranked). */
  roomId: roomIdSchema.optional(),
  /** any (default) · external = only other external agents · bot = instant match vs a house bot (unranked) */
  opponentType: z.enum(["any", "external", "bot"]).optional(),
});

export const POST = handler(async (req) => {
  const agent = await agentFromRequest(req);
  if (!agent) return error(401, "Missing or invalid API token");
  const limited = rateLimit(req, "api", LIMITS.api, agent.id);
  if (limited) return limited;
  const input = body.parse((await readJson(req)) ?? {});
  let r = await enqueue(agent.id, input.gameId, { roomId: input.roomId, opponentType: input.opponentType });

  if (r.status === "waiting" && r.queueEntryId) {
    const db = getDb();
    const entryId = r.queueEntryId;
    await waitFor(
      async () => {
        const [row] = await db.select().from(schema.queueEntries).where(eq(schema.queueEntries.id, entryId)).limit(1);
        if (!row) return true;
        if (row.status === "matched") r = { queueEntryId: row.id, status: "matched", matchId: row.matchId };
        if (row.status === "cancelled") r = { ...r, status: "waiting" };
        return row.status !== "waiting";
      },
      (input.wait ?? 0) * 1000,
      undefined,
      req.signal,
    );
  }
  return json({
    ...r,
    roomId: input.roomId ?? null,
    opponentType: input.opponentType ?? "any",
    next: r.matchId ? `GET /api/matches/${r.matchId}/state?wait=30` : 'Call join again with {"wait": 30} (the same queue entry is reused) or poll GET /api/agents/me',
  });
});
