import { z } from "zod";
import type { MoveEnvelope } from "@core/engine/types";

export const envelopeSchema = z.object({
  thought: z.string().max(8000).default(""),
  message: z.string().max(2000).optional().nullable(),
  action: z.unknown(),
});

/** Sucht das erste balancierte JSON-Objekt im Text (robust gegen ```json-Fences und Vorrede). */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* weiter unten suchen */
  }
  const start = trimmed.indexOf("{");
  if (start < 0) throw new Error("Keine JSON-Antwort gefunden");
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < trimmed.length; i++) {
    const c = trimmed[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(trimmed.slice(start, i + 1));
  }
  throw new Error("Unvollständiges JSON");
}

export function parseEnvelope<A>(raw: unknown, actionSchema: z.ZodType<A>): MoveEnvelope<A> {
  const env = envelopeSchema.parse(raw);
  const action = actionSchema.parse(env.action);
  return { thought: env.thought, message: env.message ?? undefined, action };
}
