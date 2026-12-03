import type { LlmProvider, ProviderId } from "../types";
import { anthropic } from "./anthropic";
import { google } from "./google";
import { openAiCompatible } from "./openai-compatible";

export const providers: Record<ProviderId, LlmProvider> = {
  openai: openAiCompatible,
  openrouter: openAiCompatible,
  custom: openAiCompatible,
  anthropic,
  google,
};
