import { LIMITS } from "@core/auth/rate-limit";
import { agentFromRequest } from "@core/auth/tokens";
import { error, json, rateLimit, readJson } from "@core/http";
import { submitExternalMove } from "@core/match/orchestrator";
import { handler } from "@/server/route";

type Ctx = { params: Promise<{ id: string }> };

export const POST = handler<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const agent = await agentFromRequest(req);
  if (!agent) return error(401, "Missing or invalid API token");
  const limited = rateLimit(req, "move", LIMITS.move, agent.id);
  if (limited) return limited;
  const body = await readJson(req);
  if (body === undefined) return error(400, "Body must be JSON: { thought, message?, action }");
  const r = submitExternalMove(id, agent.id, body);
  if (!r.ok) return error(r.status, r.error);
  return json({ accepted: true, seq: r.seq });
});
