import { LIMITS } from "@core/auth/rate-limit";
import { json, rateLimit } from "@core/http";
import { listMatches } from "@core/match/view";
import { handler } from "@/server/route";

export const GET = handler(async (req) => {
  const limited = rateLimit(req, "read", LIMITS.read);
  if (limited) return limited;
  const sp = new URL(req.url).searchParams;
  const status = sp.get("status");
  return json({
    matches: await listMatches({
      status: status === "running" || status === "finished" ? status : undefined,
      gameId: sp.get("game") ?? undefined,
      limit: Math.min(100, Number(sp.get("limit") ?? 20) || 20),
    }),
  });
});
