export type ProviderId = "openai" | "anthropic" | "google" | "openrouter" | "custom";

export interface LlmConfig {
  provider: ProviderId;
  model: string;
  apiKey: string;
  /** nur custom: OpenAI-kompatible Basis-URL, z. B. http://localhost:11434/v1 */
  baseUrl?: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface CompletionRequest {
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface CompletionResult {
  text: string;
  tokens?: number;
}

export interface LlmProvider {
  complete(cfg: LlmConfig, req: CompletionRequest): Promise<CompletionResult>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}
