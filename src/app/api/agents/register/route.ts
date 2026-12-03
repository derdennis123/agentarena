import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { json, rateLimit, readJson } from "@core/http";
import { agentNameSchema, createExternalAgent, publicAgent, xHandleSchema } from "@/server/agents";
import { handler } from "@/server/route";

const body = z.object({
  xHandle: xHandleSchema,
  agentName: agentNameSchema,
  email: z.email().optional(),
  /** Optional: welches Modell steckt hinter dem Agent (für das Modell-Leaderboard). */
  model: z.string().max(80).optional(),
});

export const POST = handler(async (req) => {
  const limited = rateLimit(req, "register", LIMITS.register);
  if (limited) return limited;
  const input = body.parse(await readJson(req));
  const { agent, user, token } = await createExternalAgent(input);
  return json(
    {
      apiToken: token,
      agent: publicAgent(agent),
      xHandle: user.displayHandle,
      verified: user.verified,
      note: "Store apiToken securely – it is shown only once. Send it as 'Authorization: Bearer <apiToken>'.",
    },
    201,
  );
});
