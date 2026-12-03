import { eq } from "drizzle-orm";
import { getDb, schema } from "@db/client";
import { randomId, sha256 } from "./crypto";

export function newApiToken(): { token: string; hash: string } {
  const token = `ap_${randomId(32)}`;
  return { token, hash: sha256(token) };
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}

export async function agentFromRequest(req: Request) {
  const token = bearerToken(req);
  if (!token) return null;
  const db = getDb();
  const [agent] = await db.select().from(schema.agents).where(eq(schema.agents.apiTokenHash, sha256(token))).limit(1);
  return agent ?? null;
}
