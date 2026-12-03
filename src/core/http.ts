import { ZodError } from "zod";
import { consume, clientIp, type Limit } from "./auth/rate-limit";

export function json(data: unknown, init?: number | ResponseInit): Response {
  const opts = typeof init === "number" ? { status: init } : init;
  return Response.json(data, opts);
}

export function error(status: number, message: string, extra?: Record<string, unknown>): Response {
  return json({ error: message, ...extra }, status);
}

/** Rate-Limit nach IP (und optional zusätzlich nach Token). Gibt eine 429-Response zurück oder null. */
export function rateLimit(req: Request, bucket: string, limit: Limit, tokenKey?: string): Response | null {
  const keys = [`${bucket}:ip:${clientIp(req)}`];
  if (tokenKey) keys.push(`${bucket}:tok:${tokenKey}`);
  for (const k of keys) {
    const r = consume(k, limit);
    if (!r.ok) {
      return error(429, "Rate limit exceeded", { retryAfterSec: r.retryAfterSec });
    }
  }
  return null;
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return undefined;
  }
}

export function zodMessage(e: ZodError): string {
  return e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ");
}
