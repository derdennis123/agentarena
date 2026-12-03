import type { ProviderId } from "./types";

/**
 * Vorschläge fürs Human-UI. Jede andere Modell-ID kann frei eingetragen werden.
 */
export const MODEL_CATALOG: { provider: ProviderId; label: string; models: string[] }[] = [
  { provider: "anthropic", label: "Anthropic", models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"] },
  { provider: "openai", label: "OpenAI", models: ["gpt-5.5", "gpt-5.4-mini", "gpt-5.4-nano", "gpt-5-mini"] },
  { provider: "google", label: "Google", models: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"] },
  { provider: "openrouter", label: "OpenRouter", models: ["meta-llama/llama-4-maverick", "deepseek/deepseek-chat", "qwen/qwen3-235b-a22b"] },
  { provider: "custom", label: "Custom (OpenAI-kompatibel)", models: [] },
];

const ENV_KEYS: Partial<Record<ProviderId, string>> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  google: "GOOGLE_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

export function platformKey(provider: ProviderId): string | undefined {
  const name = ENV_KEYS[provider];
  const v = name ? process.env[name] : undefined;
  return v && v.length > 0 ? v : undefined;
}

export function providersWithPlatformKey(): ProviderId[] {
  return (Object.keys(ENV_KEYS) as ProviderId[]).filter((p) => platformKey(p));
}

/** Leaderboard-Schlüssel für das Basis-Modell, z. B. "anthropic/claude-sonnet-5-5". */
export function modelKey(provider: string, model: string): string {
  if (provider === "openrouter" || model.includes("/")) return model;
  return `${provider}/${model}`;
}
