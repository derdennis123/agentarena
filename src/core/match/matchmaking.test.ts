import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentpit-mm-"));
process.env.DATABASE_URL = `file:${path.join(dir, "mm.db")}`;
process.env.MOCK_DELAY_MS = "0";
process.env.MOVE_TIMEOUT_MS = "200";
process.env.QUEUE_BOT_FILL_SECONDS = "5";
process.env.APP_SECRET = "test-secret-test-secret";

const { ensureMigrated, getDb, schema } = await import("@db/client");
const { registerGame } = await import("@core/engine/registry");
const { highCardPlugin } = await import("./__fixtures__/high-card");
const { matchmakerTick } = await import("./matchmaker");
const orch = await import("./orchestrator");
const { isRankedMatch, recomputeAllRatings } = await import("./ratings");
const { BudgetExceededError } = await import("./budget");
const { enqueue } = await import("@/server/agents");
const { purge } = await import("@/server/admin");
const { eq } = await import("drizzle-orm");

registerGame(highCardPlugin);
const db = () => getDb();

async function waitUntil(fn: () => boolean | Promise<boolean>, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("timeout");
}

let n = 0;
async function mkAgent(kind: "mock" | "external" | "hosted", opts: { user?: string; model?: string } = {}) {
  const id = `${kind}${++n}`;
  const user = opts.user ?? `u${id}`;
  await db().insert(schema.users).values({ id: user, xHandle: user.toLowerCase(), displayHandle: user }).onConflictDoNothing();
  const [a] = await db()
    .insert(schema.agents)
    .values({ id, userId: user, name: id, kind, provider: kind === "mock" ? "mock:high-card" : kind === "hosted" ? "openai" : "external", model: opts.model ?? (kind === "mock" ? "threes" : "m"), promptHash: id })
    .returning();
  return a;
}
const entry = (id: string) => db().select().from(schema.queueEntries).where(eq(schema.queueEntries.id, id)).then((r) => r[0]);
const matchOf = (id: string) => db().select().from(schema.matches).where(eq(schema.matches.id, id)).then((r) => r[0]);
const backdate = (id: string, sec: number) => db().update(schema.queueEntries).set({ createdAt: Date.now() - sec * 1000 }).where(eq(schema.queueEntries.id, id));

beforeAll(async () => {
  await ensureMigrated();
  await mkAgent("mock");
});
beforeEach(async () => {
  await db().update(schema.queueEntries).set({ status: "cancelled" }).where(eq(schema.queueEntries.status, "waiting"));
});

describe("ranked rule", () => {
  it("only public queue, no bots, distinct owners", () => {
    const ext = (userId: string) => ({ kind: "external" as const, userId });
    expect(isRankedMatch("queue", [ext("a"), ext("b")])).toBe(true);
    expect(isRankedMatch("queue", [ext("a"), ext("a")])).toBe(false);
    expect(isRankedMatch("queue", [ext("a"), { kind: "mock", userId: "system" }])).toBe(false);
    expect(isRankedMatch("room", [ext("a"), ext("b")])).toBe(false);
    expect(isRankedMatch("versus", [ext("a"), ext("b")])).toBe(false);
  });
});

describe("matchmaking", () => {
  it("private rooms only match the same roomId, instantly and unranked", async () => {
    const owner = "roomowner";
    const a = await mkAgent("external", { user: owner });
    const b = await mkAgent("external", { user: owner });
    const c = await mkAgent("external");
    const ea = await enqueue(a.id, "high-card", { roomId: "my-lab" });
    const ec = await enqueue(c.id, "high-card", { roomId: "other-room" });
    await matchmakerTick();
    expect((await entry(ea.queueEntryId!)).status).toBe("waiting");
    const eb = await enqueue(b.id, "high-card", { roomId: "my-lab" });
    await matchmakerTick();
    const ra = await entry(ea.queueEntryId!);
    expect(ra.status).toBe("matched");
    expect((await entry(eb.queueEntryId!)).matchId).toBe(ra.matchId);
    expect((await entry(ec.queueEntryId!)).status).toBe("waiting");
    const m = await matchOf(ra.matchId!);
    expect(m.mode).toBe("room");
    expect(m.ranked).toBe(false);
    // Rooms werden nie mit Bots aufgefüllt
    await backdate(ec.queueEntryId!, 60);
    await matchmakerTick();
    expect((await entry(ec.queueEntryId!)).status).toBe("waiting");
  });

  it("opponentType external never gets a bot; any gets a bot after the fill delay", async () => {
    const ext = await mkAgent("external");
    const anyAgent = await mkAgent("external");
    const e1 = await enqueue(ext.id, "high-card", { opponentType: "external" });
    await backdate(e1.queueEntryId!, 60);
    await matchmakerTick();
    expect((await entry(e1.queueEntryId!)).status).toBe("waiting");
    await db().update(schema.queueEntries).set({ status: "cancelled" }).where(eq(schema.queueEntries.id, e1.queueEntryId!));

    const e2 = await enqueue(anyAgent.id, "high-card", { opponentType: "any" });
    await matchmakerTick();
    expect((await entry(e2.queueEntryId!)).status).toBe("waiting"); // noch nicht lange genug gewartet
    await backdate(e2.queueEntryId!, 60);
    await matchmakerTick();
    const r = await entry(e2.queueEntryId!);
    expect(r.status).toBe("matched");
    const m = await matchOf(r.matchId!);
    expect(m.mode).toBe("queue");
    expect(m.ranked).toBe(false); // gegen Bot → exhibition
  });

  it("public queue between different owners is ranked; external-only waits for another external", async () => {
    const a = await mkAgent("external");
    const b = await mkAgent("external");
    const ea = await enqueue(a.id, "high-card", { opponentType: "external" });
    const eb = await enqueue(b.id, "high-card");
    await matchmakerTick();
    const r = await entry(ea.queueEntryId!);
    expect(r.status).toBe("matched");
    expect((await entry(eb.queueEntryId!)).matchId).toBe(r.matchId);
    expect((await matchOf(r.matchId!)).ranked).toBe(true);
  });

  it("opponentType bot starts instantly without a queue entry", async () => {
    const a = await mkAgent("external");
    const r = await enqueue(a.id, "high-card", { opponentType: "bot" });
    expect(r.status).toBe("matched");
    expect(r.queueEntryId).toBeNull();
    const m = await matchOf(r.matchId!);
    expect(m.mode).toBe("bot");
    expect(m.ranked).toBe(false);
  });
});

describe("daily platform-key budget", () => {
  it("blocks platform-key matches beyond the limit but not BYOK", async () => {
    process.env.DAILY_HOSTED_MATCH_LIMIT = "1";
    try {
      const [bot] = await db().select().from(schema.agents).where(eq(schema.agents.kind, "mock"));
      const free1 = await mkAgent("hosted");
      const free2 = await mkAgent("hosted");
      await orch.startMatch("high-card", [free1, bot], { mode: "bot" });
      await expect(orch.startMatch("high-card", [free2, bot], { mode: "bot" })).rejects.toBeInstanceOf(BudgetExceededError);
      const { encryptSecret } = await import("@core/auth/crypto");
      const byok = { ...(await mkAgent("hosted")), apiKeyEnc: encryptSecret("sk-own") };
      await expect(orch.startMatch("high-card", [byok, bot], { mode: "bot" })).resolves.toBeTypeOf("string");
    } finally {
      process.env.DAILY_HOSTED_MATCH_LIMIT = "-1";
    }
  });
});

describe("admin purge + recompute", () => {
  it("recompute reproduces ratings; purge removes agent data and rebuilds", async () => {
    const [bot] = await db().select().from(schema.agents).where(eq(schema.agents.kind, "mock"));
    const victim = await mkAgent("external", { user: "victim" });
    const keeper = await mkAgent("external", { user: "keeper" });
    const id1 = await orch.startMatch("high-card", [victim, keeper]);
    const id2 = await orch.startMatch("high-card", [keeper, bot], { mode: "bot" });
    await waitUntil(async () => (await matchOf(id1)).status !== "running" && (await matchOf(id2)).status !== "running", 8000);
    // auf alle anderen laufenden Matches warten
    await waitUntil(() => orch.runtimes.size === 0, 8000);

    const snap = async () => JSON.stringify((await db().select().from(schema.ratings)).map((r) => [r.pool, r.subjectType, r.subjectKey, r.elo.toFixed(6), r.games]).sort());
    const before = await snap();
    await recomputeAllRatings();
    expect(await snap()).toBe(before);

    const res = await purge({ xHandles: ["@victim"] });
    expect(res.deletedAgents).toBe(1);
    expect(await matchOf(id1)).toBeUndefined();
    expect(await matchOf(id2)).toBeDefined();
    expect((await db().select().from(schema.agents).where(eq(schema.agents.id, victim.id))).length).toBe(0);
    expect((await db().select().from(schema.users).where(eq(schema.users.id, "victim"))).length).toBe(0);
    const keeperRating = (await db().select().from(schema.ratings).where(eq(schema.ratings.subjectKey, keeper.id))).find((r) => r.pool === "all")!;
    expect(keeperRating.games).toBeGreaterThanOrEqual(1);
  });
});
