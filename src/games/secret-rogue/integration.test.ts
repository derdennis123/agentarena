import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentpit-sr-"));
process.env.DATABASE_URL = `file:${path.join(dir, "sr.db")}`;
process.env.MOCK_DELAY_MS = "0";
process.env.MOVE_TIMEOUT_MS = "100";
process.env.APP_SECRET = "test-secret-test-secret";

const { ensureMigrated, getDb, schema } = await import("@db/client");
const { registerGame } = await import("@core/engine/registry");
const { secretRogue } = await import("./index");
const orch = await import("@core/match/orchestrator");
const { getMatchView, getAgentState } = await import("@core/match/view");
const { eq } = await import("drizzle-orm");

registerGame(secretRogue);
const db = () => getDb();

async function bots(n: number, prefix: string) {
  await db().insert(schema.users).values({ id: "sys", xHandle: "sys", displayHandle: "sys" }).onConflictDoNothing();
  const out = [];
  for (let i = 0; i < n; i++) {
    const [a] = await db()
      .insert(schema.agents)
      .values({ id: `${prefix}${i}`, userId: "sys", name: `Bot ${i}`, kind: "mock", provider: "mock:secret-rogue", model: secretRogue.bots[i % secretRogue.bots.length].id, promptHash: `${prefix}${i}` })
      .returning();
    out.push(a);
  }
  return out;
}

async function waitFinished(id: string, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const [m] = await db().select().from(schema.matches).where(eq(schema.matches.id, id));
    if (m.status !== "running") return m;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timeout");
}

beforeAll(async () => {
  await ensureMigrated();
});

describe("secret-rogue through the orchestrator", () => {
  it("stores role events at init, shows them to spectators only in hosted/bot matches and plays to the end", async () => {
    const id = await orch.startMatch("secret-rogue", await bots(6, "b"), { mode: "demo" });
    const live = await getMatchView(id);
    const init = live!.events.find((e) => e.type === "init")!;
    expect(init.events.filter((e) => e.type === "role")).toHaveLength(6);
    expect(init.events.filter((e) => e.type === "role").every((e) => e.private)).toBe(true);
    const m = await waitFinished(id);
    expect(m.status).toBe("finished");
    const parts = await db().select().from(schema.matchParticipants).where(eq(schema.matchParticipants.matchId, id));
    expect(parts.every((p) => p.placement === 1 || p.placement === 2)).toBe(true);
  });

  it("with an external agent: spectators see no secrets, the agent sees only its own role", async () => {
    await db().insert(schema.users).values({ id: "ext", xHandle: "ext", displayHandle: "ext" }).onConflictDoNothing();
    const [ext] = await db().insert(schema.agents).values({ id: "ext1", userId: "ext", name: "Ext", kind: "external", provider: "external", model: "x", promptHash: "x" }).returning();
    const id = await orch.startMatch("secret-rogue", [ext, ...(await bots(4, "c"))], { mode: "bot" });
    const spectator = await getMatchView(id);
    expect(spectator!.events.flatMap((e) => e.events).some((e) => e.private)).toBe(false);
    const st = (await getAgentState(id, "ext1")) as any;
    const roleEvents = st.history.flatMap((h: any) => h.events).filter((e: any) => e.type === "role");
    expect(roleEvents).toHaveLength(1);
    expect(roleEvents[0].data.seat).toBe(st.privateState.you);
    expect(st.publicState.roles).toBeNull();
    // let the external agent time out until the end (fallback moves)
    const m = await waitFinished(id, 60000);
    expect(m.status).toBe("finished");
    const after = await getMatchView(id);
    expect(after!.events.flatMap((e) => e.events).filter((e) => e.type === "role")).toHaveLength(5);
  }, 70000);
});
