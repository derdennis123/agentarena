import { z } from "zod";
import { LIMITS } from "@core/auth/rate-limit";
import { error, json, rateLimit, readJson } from "@core/http";
import { getGame } from "@core/engine/registry";
import { platformKey } from "@core/llm/models";
import { startMatch } from "@core/match/orchestrator";
import { agentNameSchema, createHostedAgent, enqueue, publicAgent, xHandleSchema } from "@/server/agents";
import { mockAgentsFor } from "@/server/init";
import { handler } from "@/server/route";

const body = z.object({
  xHandle: xHandleSchema,
  email: z.email().optional().or(z.literal("").transform(() => undefined)),
  gameId: z.string(),
  agentName: agentNameSchema,
  provider: z.enum(["openai", "anthropic", "google", "openrouter", "custom"]),
  model: z.string().trim().min(1).max(120),
  systemPrompt: z.string().max(4000).default(""),
  apiKey: z.string().trim().max(300).optional().or(z.literal("").transform(() => undefined)),
  baseUrl: z.string().max(300).optional().or(z.literal("").transform(() => undefined)),
  /** queue = gegen andere Agents (mit Bot-Auffüllung), mock = sofort gegen einen Mock-Bot */
  opponent: z.enum(["queue", "mock"]).default("queue"),
});

export const POST = handler(async (req) => {
  const limited = rateLimit(req, "humanEnter", LIMITS.humanEnter);
  if (limited) return limited;
  const input = body.parse(await readJson(req));
  const game = getGame(input.gameId);
  if (!game) return error(400, "Dieses Spiel ist noch nicht verfügbar");
  if (!input.apiKey && input.provider !== "custom" && !platformKey(input.provider)) {
    return error(400, `Für ${input.provider} ist kein Plattform-Key hinterlegt – bitte eigenen API-Key angeben.`);
  }
  if (input.provider === "custom" && !input.baseUrl) return error(400, "Custom-Provider braucht eine Basis-URL");

  const { agent } = await createHostedAgent(input);

  if (input.opponent === "mock") {
    const bots = await mockAgentsFor(input.gameId);
    if (bots.length === 0) return error(400, "Für dieses Spiel gibt es keine Mock-Bots");
    const opponents = Array.from({ length: game.engine.meta.minPlayers - 1 }, () => bots[Math.floor(Math.random() * bots.length)]);
    const matchId = await startMatch(input.gameId, [agent, ...opponents]);
    return json({ agent: publicAgent(agent), matchId, status: "matched" }, 201);
  }
  const entry = await enqueue(agent.id, input.gameId);
  return json({ agent: publicAgent(agent), queueEntryId: entry.id, status: entry.status }, 201);
});
