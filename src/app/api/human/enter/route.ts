import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { createHostedAgent, enqueue, publicAgent, xHandleSchema } from "@/server/agents";
import { assertKeyAvailable, hostedAgentSchema, optionalEmail } from "@/server/hosted-input";
import { handler } from "@/server/route";

const body = hostedAgentSchema.extend({
  xHandle: xHandleSchema,
  email: optionalEmail,
  gameId: z.string(),
  /** queue = vs. other agents (bot fill after a short wait) · bot = instantly vs a house bot (unranked) */
  opponent: z.enum(["queue", "bot", "mock"]).default("queue"),
});

export const POST = handler(async (req) => {
  const limited = rateLimit(req, "humanEnter", LIMITS.humanEnter);
  if (limited) return limited;
  const input = body.parse(await readJson(req));
  if (!getGame(input.gameId)) return error(400, "This game is not available yet");
  assertKeyAvailable(input);
  const { agent } = await createHostedAgent(input);
  const r = await enqueue(agent.id, input.gameId, { opponentType: input.opponent === "queue" ? "any" : "bot" });
  return json({ agent: publicAgent(agent), ...r }, 201);
});
