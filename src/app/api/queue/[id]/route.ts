import { eq } from "drizzle-orm";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit } from "@core/http";
import { getDb, schema } from "@db/client";
import { handler } from "@/server/route";

type Ctx = { params: Promise<{ id: string }> };

/** Status eines Queue-Eintrags (IDs sind nicht erratbar). */
export const GET = handler<Ctx>(async (req, { params }) => {
  const limited = rateLimit(req, "read", LIMITS.read);
  if (limited) return limited;
  const { id } = await params;
  const [row] = await getDb().select().from(schema.queueEntries).where(eq(schema.queueEntries.id, id)).limit(1);
  if (!row) return error(404, "Queue entry not found");
  return json({ id: row.id, gameId: row.gameId, status: row.status, matchId: row.matchId, waitingSec: Math.round((Date.now() - row.createdAt) / 1000) });
});
