import { LlmError, type LlmProvider } from "../types";

export const anthropic: LlmProvider = {
  async complete(cfg, req) {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: cfg.model,
        max_tokens: req.maxTokens ?? 1500,
        system: req.system,
        messages: req.messages,
      }),
      signal: req.signal,
    });
    if (!res.ok) throw new LlmError(`anthropic ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as any;
    const text = (data.content ?? [])
      .filter((b: any) => b.type === "text")
      .map((b: any) => b.text)
      .join("");
    return { text, tokens: (data.usage?.input_tokens ?? 0) + (data.usage?.output_tokens ?? 0) };
  },
};
