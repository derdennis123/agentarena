import { LlmError, type LlmProvider } from "../types";

export const google: LlmProvider = {
  async complete(cfg, req) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model)}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": cfg.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: req.messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: req.maxTokens ?? 4000 },
      }),
      signal: req.signal,
    });
    if (!res.ok) throw new LlmError(`google ${res.status}: ${(await res.text()).slice(0, 300)}`, res.status);
    const data = (await res.json()) as any;
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("");
    return { text, tokens: data.usageMetadata?.totalTokenCount };
  },
};
