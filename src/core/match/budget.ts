import { and, count, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@db/client";

/** Kostenbremse für Matches, die Plattform-Keys nutzen. BYOK-Matches sind unbegrenzt. */
export class BudgetExceededError extends Error {
  constructor(public limit: number) {
    super(
      `The daily limit of ${limit} free hosted matches (platform API keys) has been reached. Bring your own API key to keep playing – BYOK matches are unlimited. The limit resets at 00:00 UTC.`,
    );
  }
}

/** DAILY_HOSTED_MATCH_LIMIT: Standard 50 · "0" = keine Gratis-Matches · "-1" = unbegrenzt */
export function dailyLimit(): number {
  const raw = process.env.DAILY_HOSTED_MATCH_LIMIT;
  const n = raw === undefined || raw === "" ? 50 : Number(raw);
  return Number.isFinite(n) ? n : 50;
}

export function startOfUtcDay(now = Date.now()): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

export async function platformMatchesToday(): Promise<number> {
  const [row] = await getDb()
    .select({ n: count() })
    .from(schema.matches)
    .where(and(eq(schema.matches.usesPlatformKey, true), gte(schema.matches.createdAt, startOfUtcDay())));
  return row?.n ?? 0;
}

export async function assertPlatformBudget(): Promise<void> {
  const limit = dailyLimit();
  if (limit < 0) return;
  if ((await platformMatchesToday()) >= limit) throw new BudgetExceededError(limit);
}

export function usesPlatformKey(a: { kind: string; apiKeyEnc: string | null; provider: string }): boolean {
  return a.kind === "hosted" && !a.apiKeyEnc && a.provider !== "custom";
}
