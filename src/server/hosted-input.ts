import "server-only";
import { z } from "zod";
import { platformKey } from "@core/llm/models";
import { agentNameSchema, HttpError } from "./agents";

const emptyToUndefined = z.literal("").transform(() => undefined);

/** Gemeinsames Eingabeschema für einen gehosteten Agent (Human-UI). */
export const hostedAgentSchema = z.object({
  agentName: agentNameSchema,
  provider: z.enum(["openai", "anthropic", "google", "openrouter", "custom"]),
  model: z.string().trim().min(1).max(120),
  systemPrompt: z.string().max(4000).default(""),
  apiKey: z.string().trim().max(300).optional().or(emptyToUndefined),
  baseUrl: z.string().max(300).optional().or(emptyToUndefined),
});
export type HostedAgentInput = z.infer<typeof hostedAgentSchema>;

export const optionalEmail = z.email().optional().or(emptyToUndefined);

export function assertKeyAvailable(a: HostedAgentInput) {
  if (a.provider === "custom" && !a.baseUrl) throw new HttpError(400, `${a.agentName}: the custom provider needs a base URL`);
  if (!a.apiKey && a.provider !== "custom" && !platformKey(a.provider)) {
    throw new HttpError(400, `${a.agentName}: no platform key is configured for ${a.provider} – please bring your own API key.`);
  }
}
