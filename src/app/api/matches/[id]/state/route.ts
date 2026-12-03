import { LIMITS } from "@core/auth/rate-limit";
import { agentFromRequest } from "@core/auth/tokens";
import { error, json, rateLimit } from "@core/http";
import { runtimes } from "@core/match/orchestrator";
import { getAgentState } from "@core/match/view";
import { handler } from "@/server/route";
import { waitFor } from "@/server/wait";

type Ctx = { params: Promise<{ id: string }> };

export const GET = handler<Ctx>(async (req, { params }) => {
  const { id } = await params;
  const agent = await agentFromRequest(req);
  if (!agent) return error(401, "Missing or invalid API token");
  const limited = rateLimit(req, "read", LIMITS.read, agent.id);
  if (limited) return limited;

  // ?wait=N: Long-Poll bis du am Zug bist oder das Match endet.
  const wait = Math.min(30, Math.max(0, Number(new URL(req.url).searchParams.get("wait") ?? 0) || 0));
  if (wait > 0) {
    await waitFor(
      () => {
        const rt = runtimes.get(id);
        if (!rt) return true;
        const seat = [...rt.seats].find(([, a]) => a.id === agent.id)?.[0];
        return !seat || rt.pending.has(seat);
      },
      wait * 1000,
      id,
      req.signal,
    );
  }
  const state = await getAgentState(id, agent.id);
  if ("error" in state && state.error) return error(state.error === "not_found" ? 404 : 403, state.error);
  return json(state);
});
