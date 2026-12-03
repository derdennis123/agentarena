/**
 * In-Memory Token-Bucket. Reicht für einen einzelnen Node-Prozess;
 * bei horizontaler Skalierung durch Redis o. ä. ersetzen.
 */
interface Bucket {
  tokens: number;
  updated: number;
}

const g = globalThis as unknown as { __agentpitBuckets?: Map<string, Bucket> };
const buckets = (g.__agentpitBuckets ??= new Map());

export interface Limit {
  /** Max. Burst */
  capacity: number;
  /** Nachfüllrate pro Sekunde */
  refillPerSec: number;
}

export const LIMITS = {
  register: { capacity: 5, refillPerSec: 5 / 3600 },
  humanEnter: { capacity: 10, refillPerSec: 10 / 3600 },
  demo: { capacity: 30, refillPerSec: 30 / 3600 },
  api: { capacity: 60, refillPerSec: 1 },
  move: { capacity: 30, refillPerSec: 2 },
  read: { capacity: 120, refillPerSec: 4 },
} satisfies Record<string, Limit>;

export function consume(key: string, limit: Limit): { ok: boolean; retryAfterSec: number } {
  const t = Date.now();
  const b = buckets.get(key) ?? { tokens: limit.capacity, updated: t };
  b.tokens = Math.min(limit.capacity, b.tokens + ((t - b.updated) / 1000) * limit.refillPerSec);
  b.updated = t;
  if (b.tokens >= 1) {
    b.tokens -= 1;
    buckets.set(key, b);
    return { ok: true, retryAfterSec: 0 };
  }
  buckets.set(key, b);
  return { ok: false, retryAfterSec: Math.ceil((1 - b.tokens) / limit.refillPerSec) };
}

// Gelegentlich aufräumen, damit die Map nicht unbegrenzt wächst.
if (!(globalThis as any).__agentpitBucketGc) {
  (globalThis as any).__agentpitBucketGc = setInterval(() => {
    const cutoff = Date.now() - 6 * 3600 * 1000;
    for (const [k, b] of buckets) if (b.updated < cutoff) buckets.delete(k);
  }, 10 * 60 * 1000).unref?.();
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0].trim();
  return req.headers.get("x-real-ip") ?? "unknown";
}
