import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit } from "@core/http";
import { getMatchView } from "@core/match/view";
import { handler } from "@/server/route";

type Ctx = { params: Promise<{ id: string }> };

/** Öffentliche Zuschauer-Sicht (respektiert die Thought-Sichtbarkeitsregeln). */
export const GET = handler<Ctx>(async (req, { params }) => {
  const limited = rateLimit(req, "read", LIMITS.read);
  if (limited) return limited;
  const { id } = await params;
  const view = await getMatchView(id);
  if (!view) return error(404, "Match not found");
  return json(view);
});
