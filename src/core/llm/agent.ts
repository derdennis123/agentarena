import type { GameEngine, MoveEnvelope, Seat } from "@core/engine/types";
import { ZodError } from "zod";
import { extractJson, parseEnvelope } from "./parse";
import { buildSystemPrompt, buildTurnPrompt } from "./prompt";
import { providers } from "./providers";
import type { ChatMessage, LlmConfig } from "./types";

export const MAX_RETRIES = 2;
const CALL_TIMEOUT_MS = 90_000;

export interface LlmDecision<A> {
  envelope: MoveEnvelope<A>;
  retries: number;
  tokens: number;
  latencyMs: number;
}

/**
 * Fragt das LLM nach einem Zug. `validate` prüft gegen die Engine (applyMove-Dry-Run)
 * und liefert einen Fehlertext oder null. Ungültige Antworten werden mit Feedback
 * bis zu MAX_RETRIES-mal wiederholt. Gibt null zurück, wenn alles fehlschlägt.
 */
export async function llmDecide<A>(params: {
  engine: GameEngine<any, A>;
  cfg: LlmConfig;
  ownerPrompt: string;
  seat: Seat;
  privateState: unknown;
  publicState: unknown;
  validMoves: unknown;
  history: unknown[];
  validate: (env: MoveEnvelope<A>) => string | null;
  onError?: (err: string) => void;
}): Promise<LlmDecision<A> | null> {
  const system = buildSystemPrompt(params.engine, params.ownerPrompt);
  const messages: ChatMessage[] = [{ role: "user", content: buildTurnPrompt(params) }];
  const started = Date.now();
  let tokens = 0;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    let text = "";
    try {
      const res = await providers[params.cfg.provider].complete(params.cfg, {
        system,
        messages,
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
      text = res.text;
      tokens += res.tokens ?? 0;
      const envelope = parseEnvelope(extractJson(text), params.engine.actionSchema);
      const err = params.validate(envelope);
      if (!err) return { envelope, retries: attempt, tokens, latencyMs: Date.now() - started };
      feedback(`Invalid move: ${err}`, text);
    } catch (e) {
      const msg = e instanceof ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") : String((e as Error).message ?? e);
      params.onError?.(msg);
      // Provider-/Netzwerkfehler (kein Text) nicht mit Feedback wiederholen, sondern einfach erneut versuchen.
      if (text) feedback(`Your response could not be parsed: ${msg}`, text);
    }
  }
  return null;

  function feedback(msg: string, previous: string) {
    messages.push({ role: "assistant", content: previous.slice(0, 4000) || "(empty)" });
    messages.push({ role: "user", content: `${msg}\nPick one of the valid moves and reply with a single JSON object.` });
  }
}
