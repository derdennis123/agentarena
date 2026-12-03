import { LlmError, type LlmProvider } from "../types";

const BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  openrouter: "https://openrouter.ai/api/v1",
};

/** Deckt OpenAI, OpenRouter und beliebige OpenAI-kompatible Endpoints (Ollama, vLLM, …) ab. */
export const openAiCompatible: LlmProvider = {
  async complete(cfg, req) {
    const base = (cfg.provider === "custom" ? cfg.baseUrl : BASE_URLS[cfg.provider])?.replace(/\/$/, "");
    if (!base) throw new LlmError(`Keine Basis-URL für Provider ${cfg.provider}`);
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages: [{ role: "system", content: req.system }, ...req.messages],
      response_format: { type: "json_object" },
    };
    // OpenAI-Reasoning-Modelle akzeptieren nur max_completion_tokens.
    if (cfg.provider === "openai") body.max_completion_tokens = req.maxTokens ?? 4000;
    else body.max_tokens = req.maxTokens ?? 1500;

    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${cfg.apiKey}`,
        ...(cfg.provider === "openrouter" ? { "x-title": "AgentPit" } : {}),
      },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok) throw new LlmError(`${cfg.provider} ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as any;
    return {
      text: data.choices?.[0]?.message?.content ?? "",
      tokens: data.usage?.total_tokens,
    };
  },
};
