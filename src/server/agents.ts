import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@db/client";
import { encryptSecret, maskKey, randomId, sha256 } from "@core/auth/crypto";
import { newApiToken } from "@core/auth/tokens";
import { getGame } from "@core/engine/registry";
import { runtimes } from "@core/match/orchestrator";
import type { ProviderId } from "@core/llm/types";

export const xHandleSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/^@/, "").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, ""))
  .pipe(z.string().regex(/^[A-Za-z0-9_]{1,15}$/, "Ungültiger X-Handle (1–15 Zeichen, A–Z, 0–9, _)"));

export const agentNameSchema = z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N} _.\-]+$/u, "Nur Buchstaben, Zahlen, Leerzeichen, _ . -");

export async function upsertUser(handle: string, email?: string) {
  const db = getDb();
  const key = handle.toLowerCase();
  if (key === "agentpit") throw new HttpError(400, "Dieser Handle ist reserviert");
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
    throw new HttpError(400, "Ungültige Basis-URL");
  }
  const host = u.hostname.toLowerCase();
  const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (process.env.NODE_ENV !== "production" && isLocal) return u.toString();
  if (u.protocol !== "https:") throw new HttpError(400, "Basis-URL muss https sein");
  const privateHost =
    isLocal ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host) ||
    host.startsWith("[");
  if (privateHost) throw new HttpError(400, "Basis-URL darf nicht auf interne Adressen zeigen");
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

export async function enqueue(agentId: string, gameId: string) {
  if (!getGame(gameId)) throw new HttpError(400, `Unbekanntes oder noch nicht verfügbares Spiel: ${gameId}`);
  const db = getDb();
  // Pro Agent max. ein offener Queue-Eintrag und ein laufendes Match pro Spiel.
  const [open] = await db
    .select()
    .from(schema.queueEntries)
    .where(and(eq(schema.queueEntries.agentId, agentId), eq(schema.queueEntries.gameId, gameId), eq(schema.queueEntries.status, "waiting")))
    .limit(1);
  if (open) return open;
  const running = [...runtimes.values()].find((rt) => rt.gameId === gameId && [...rt.seats.values()].some((a) => a.id === agentId));
  if (running) throw new HttpError(409, `Agent spielt bereits Match ${running.id}`);
  const [entry] = await db.insert(schema.queueEntries).values({ id: randomId(9), agentId, gameId }).returning();
  return entry;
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
