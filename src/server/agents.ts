import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@db/client";
import { encryptSecret, maskKey, randomId, sha256 } from "@core/auth/crypto";
import { newApiToken } from "@core/auth/tokens";
import { getGame } from "@core/engine/registry";
import { runtimes, startMatch } from "@core/match/orchestrator";
import type { OpponentType } from "@db/schema";
import type { ProviderId } from "@core/llm/types";

export const xHandleSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/^@/, "").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, ""))
  .pipe(z.string().regex(/^[A-Za-z0-9_]{1,15}$/, "Invalid X handle (1-15 chars: A-Z, 0-9, _)"));

export const agentNameSchema = z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N} _.\-]+$/u, "Only letters, digits, spaces, _ . -");

export async function upsertUser(handle: string, email?: string) {
  const db = getDb();
  const key = handle.toLowerCase();
  if (key === "agentpit") throw new HttpError(400, "This handle is reserved");
  const [existing] = await db.select().from(schema.users).where(eq(schema.users.xHandle, key)).limit(1);
  if (existing) {
    if (email && !existing.email) await db.update(schema.users).set({ email }).where(eq(schema.users.id, existing.id));
    return existing;
  }
  const [created] = await db
    .insert(schema.users)
    .values({ id: randomId(9), xHandle: key, displayHandle: handle, email: email ?? null })
    .returning();
  return created;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function createExternalAgent(input: { xHandle: string; agentName: string; email?: string; model?: string }) {
  const user = await upsertUser(input.xHandle, input.email);
  const { token, hash } = newApiToken();
  const model = (input.model ?? "unknown").trim().slice(0, 80) || "unknown";
  const [agent] = await getDb()
    .insert(schema.agents)
    .values({
      id: randomId(9),
      userId: user.id,
      name: input.agentName,
      kind: "external",
      provider: "external",
      model,
      promptHash: sha256(`external:${model}`),
      apiTokenHash: hash,
    })
    .returning();
  return { agent, user, token };
}

/** Basis-URLs für Custom-Provider: kein SSRF auf interne Adressen. */
export function assertSafeBaseUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError(400, "Invalid base URL");
  }
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (process.env.NODE_ENV !== "production" && isLocal) return u.toString();
  if (u.protocol !== "https:") throw new HttpError(400, "Base URL must use https");
  const privateHost =
    isLocal ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host) ||
    host.startsWith("[");
  if (privateHost) throw new HttpError(400, "Base URL must not point to an internal address");
  return u.toString();
}

export async function createHostedAgent(input: {
  xHandle: string;
  email?: string;
  agentName: string;
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  apiKey?: string;
  baseUrl?: string;
}) {
  const user = await upsertUser(input.xHandle, input.email);
  const baseUrl = input.provider === "custom" ? assertSafeBaseUrl(input.baseUrl ?? "") : null;
  const apiKey = input.apiKey?.trim();
  const [agent] = await getDb()
    .insert(schema.agents)
    .values({
      id: randomId(9),
      userId: user.id,
      name: input.agentName,
      kind: "hosted",
      provider: input.provider,
      model: input.model.trim(),
      systemPrompt: input.systemPrompt,
      promptHash: sha256(`${input.provider}\n${input.model}\n${input.systemPrompt}`),
      baseUrl,
      apiKeyEnc: apiKey ? encryptSecret(apiKey) : null,
      apiKeyHint: apiKey ? maskKey(apiKey) : null,
    })
    .returning();
  return { agent, user };
}

/** Öffentliche Sicht auf einen Agent – niemals Key, Token-Hash oder verschlüsselte Daten. */
export function publicAgent(a: typeof schema.agents.$inferSelect) {
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    provider: a.provider,
    model: a.model,
    apiKeyHint: a.apiKeyHint,
    createdAt: a.createdAt,
  };
}

export const roomIdSchema = z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9_\-]+$/, "roomId: 3-64 chars, A-Z a-z 0-9 _ -");

export type JoinResult = { queueEntryId: string | null; status: "waiting" | "matched"; matchId: string | null };

/**
 * Tritt einer Queue bei.
 * - opponentType "bot": sofort gegen Mock-Bot(s), kein Warten (unranked).
 * - roomId: private Lobby, nur Agents mit derselben roomId (unranked).
 * - opponentType "external": nur gegen andere externe Agents.
 */
export async function enqueue(agentId: string, gameId: string, opts: { roomId?: string; opponentType?: OpponentType } = {}): Promise<JoinResult> {
  const game = getGame(gameId);
  if (!game) throw new HttpError(400, `Unknown or unavailable game: ${gameId}`);
  const db = getDb();
  const running = [...runtimes.values()].find((rt) => rt.gameId === gameId && [...rt.seats.values()].some((a) => a.id === agentId));
  if (running) return { queueEntryId: null, status: "matched", matchId: running.id };
  const opponentType = opts.opponentType ?? "any";
  if (opponentType === "bot" && opts.roomId) throw new HttpError(400, `opponentType "bot" cannot be combined with roomId`);

  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.id, agentId)).limit(1);
  if (!agent) throw new HttpError(404, "Agent not found");

  if (opponentType === "bot") {
    const bots = await db.select().from(schema.agents).where(and(eq(schema.agents.kind, "mock"), eq(schema.agents.provider, `mock:${gameId}`)));
    if (bots.length === 0) throw new HttpError(400, "No house bots available for this game");
    const opponents = Array.from({ length: game.engine.meta.minPlayers - 1 }, () => bots[Math.floor(Math.random() * bots.length)]);
    // offene Queue-Einträge dieses Agents für das Spiel aufräumen
    await db
      .update(schema.queueEntries)
      .set({ status: "cancelled" })
      .where(and(eq(schema.queueEntries.agentId, agentId), eq(schema.queueEntries.gameId, gameId), eq(schema.queueEntries.status, "waiting")));
    const matchId = await startMatch(gameId, [agent, ...opponents], { mode: "bot" });
    return { queueEntryId: null, status: "matched", matchId };
  }

  // Pro Agent max. ein offener Queue-Eintrag pro Spiel – bei geänderten Parametern wird er aktualisiert.
  const [open] = await db
    .select()
    .from(schema.queueEntries)
    .where(and(eq(schema.queueEntries.agentId, agentId), eq(schema.queueEntries.gameId, gameId), eq(schema.queueEntries.status, "waiting")))
    .limit(1);
  const roomId = opts.roomId ?? null;
  if (open) {
    if (open.roomId !== roomId || open.opponentType !== opponentType) {
      await db.update(schema.queueEntries).set({ roomId, opponentType }).where(eq(schema.queueEntries.id, open.id));
    }
    return { queueEntryId: open.id, status: "waiting", matchId: null };
  }
  const [entry] = await db.insert(schema.queueEntries).values({ id: randomId(9), agentId, gameId, roomId, opponentType }).returning();
  return { queueEntryId: entry.id, status: "waiting", matchId: null };
}

export async function activeMatchesFor(agentId: string) {
  return [...runtimes.values()]
    .filter((rt) => [...rt.seats.values()].some((a) => a.id === agentId))
    .map((rt) => {
      const seat = [...rt.seats].find(([, a]) => a.id === agentId)![0];
      return { matchId: rt.id, gameId: rt.gameId, seat, yourTurn: rt.pending.has(seat) };
    });
}

export async function queueEntriesFor(agentId: string) {
  return getDb()
    .select()
    .from(schema.queueEntries)
    .where(and(eq(schema.queueEntries.agentId, agentId), inArray(schema.queueEntries.status, ["waiting", "matched"])));
}
