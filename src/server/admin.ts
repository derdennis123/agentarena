import "server-only";
import crypto from "node:crypto";
import { eq, inArray, ne, or } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { runtimes } from "@core/match/orchestrator";
import { recomputeAllRatings } from "@core/match/ratings";
import { bearerToken } from "@core/auth/tokens";
import { SYSTEM_USER_ID } from "./init";

/** Admin-Endpoints sind nur aktiv, wenn ADMIN_TOKEN gesetzt ist (min. 24 Zeichen). */
export function isAdmin(req: Request): boolean {
  const expected = process.env.ADMIN_TOKEN;
  const given = bearerToken(req);
  if (!expected || expected.length < 24 || !given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function overview() {
  const db = getDb();
  const users = await db.select().from(schema.users).where(ne(schema.users.id, SYSTEM_USER_ID));
  const agents = await db.select().from(schema.agents).where(ne(schema.agents.kind, "mock"));
  const matches = await db.select().from(schema.matches);
  const parts = await db.select().from(schema.matchParticipants);
  return {
    users: users.map((u) => ({ id: u.id, xHandle: u.displayHandle, email: u.email ? "(set)" : null })),
    agents: agents.map((a) => ({ id: a.id, name: a.name, kind: a.kind, model: a.model, userId: a.userId })),
    matches: matches.map((m) => ({
      id: m.id,
      gameId: m.gameId,
      status: m.status,
      mode: m.mode,
      ranked: m.ranked,
      createdAt: new Date(m.createdAt).toISOString(),
      agents: parts.filter((p) => p.matchId === m.id).map((p) => p.agentId),
    })),
  };
}

/**
 * Löscht Agents (inkl. ihrer Matches, Queue-Einträge und leerer User) sowie einzelne Matches
 * und baut danach alle Ratings neu auf. Laufende Matches werden nicht angefasst.
 */
export async function purge(input: { agentIds?: string[]; xHandles?: string[]; matchIds?: string[] }) {
  const db = getDb();
  const handles = (input.xHandles ?? []).map((h) => h.replace(/^@/, "").toLowerCase());
  const users = handles.length ? await db.select().from(schema.users).where(inArray(schema.users.xHandle, handles)) : [];
  const userIds = users.map((u) => u.id).filter((id) => id !== SYSTEM_USER_ID);
  const agentRows = await db
    .select()
    .from(schema.agents)
    .where(or(inArray(schema.agents.id, input.agentIds?.length ? input.agentIds : ["-"]), inArray(schema.agents.userId, userIds.length ? userIds : ["-"])));
  const agentIds = agentRows.filter((a) => a.kind !== "mock").map((a) => a.id);

  const viaAgents = agentIds.length
    ? (await db.select({ id: schema.matchParticipants.matchId }).from(schema.matchParticipants).where(inArray(schema.matchParticipants.agentId, agentIds))).map((r) => r.id)
    : [];
  const matchIds = [...new Set([...viaAgents, ...(input.matchIds ?? [])])];
  const busy = matchIds.filter((id) => runtimes.has(id));
  if (busy.length) throw new Error(`Matches still running: ${busy.join(", ")}`);

  await db.transaction(async (tx) => {
    if (matchIds.length) {
      await tx.delete(schema.matchEvents).where(inArray(schema.matchEvents.matchId, matchIds));
      await tx.delete(schema.matchParticipants).where(inArray(schema.matchParticipants.matchId, matchIds));
      await tx.delete(schema.queueEntries).where(inArray(schema.queueEntries.matchId, matchIds));
      await tx.delete(schema.matches).where(inArray(schema.matches.id, matchIds));
    }
    if (agentIds.length) {
      await tx.delete(schema.queueEntries).where(inArray(schema.queueEntries.agentId, agentIds));
      await tx.delete(schema.ratings).where(inArray(schema.ratings.subjectKey, agentIds));
      await tx.delete(schema.agents).where(inArray(schema.agents.id, agentIds));
    }
    // User ohne verbleibende Agents entfernen
    const ownerIds = [...new Set([...agentRows.map((a) => a.userId), ...userIds])].filter((id) => id !== SYSTEM_USER_ID);
    for (const uid of ownerIds) {
      const [left] = await tx.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.userId, uid)).limit(1);
      if (!left) await tx.delete(schema.users).where(eq(schema.users.id, uid));
    }
  });
  const recomputed = await recomputeAllRatings();
  return { deletedAgents: agentIds.length, deletedMatches: matchIds.length, recomputedFrom: recomputed.matches };
}
