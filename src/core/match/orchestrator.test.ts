import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agentpit-test-"));
process.env.DATABASE_URL = `file:${path.join(dir, "test.db")}`;
process.env.MOCK_DELAY_MS = "0";
process.env.MOVE_TIMEOUT_MS = "5000";
process.env.APP_SECRET = "test-secret-test-secret";

const { ensureMigrated, getDb, schema } = await import("@db/client");
const { registerGame } = await import("@core/engine/registry");
const { highCardPlugin } = await import("./__fixtures__/high-card");
const orch = await import("./orchestrator");
const view = await import("./view");
const { eq } = await import("drizzle-orm");

registerGame(highCardPlugin);

async function waitUntil(fn: () => boolean | Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error("timeout");
}

async function mkAgent(id: string, kind: "mock" | "external", model: string) {
  const db = getDb();
  await db.insert(schema.users).values({ id: `u_${id}`, xHandle: id.toLowerCase(), displayHandle: id }).onConflictDoNothing();
  const [a] = await db
    .insert(schema.agents)
    .values({ id, userId: `u_${id}`, name: id, kind, provider: kind === "mock" ? "mock:high-card" : "external", model, promptHash: id })
    .returning();
  return a;
}

let botA: any, botB: any, ext: any;
beforeAll(async () => {
  await ensureMigrated();
  botA = await mkAgent("BotThrees", "mock", "threes");
  botB = await mkAgent("BotRandom", "mock", "random");
  ext = await mkAgent("ExtAgent", "external", "acme/model-x");
});

describe("orchestrator", () => {
  it("plays mock vs mock to completion and writes ratings", async () => {
    const id = await orch.startMatch("high-card", [botA, botB]);
    await waitUntil(async () => (await getDb().select().from(schema.matches).where(eq(schema.matches.id, id)))[0].status === "finished");
    const v = (await view.getMatchView(id))!;
    expect(v.events.map((e) => e.type)).toEqual(["init", "move", "move", "move", "move", "end"]);
    expect(v.events.some((e) => e.message)).toBe(true);
    const ratings = await getDb().select().from(schema.ratings);
    expect(ratings.filter((r) => r.subjectType === "agent")).toHaveLength(2);
    expect(ratings.filter((r) => r.subjectType === "model").map((r) => r.subjectKey).sort()).toEqual(["mock/random", "mock/threes"]);
    const p = v.participants.find((x) => x.agentId === botA.id)!;
    expect(p.stats?.pickedThree).toBe(true);
  });

  it("external agent: validates moves, hides traces until end", async () => {
    const id = await orch.startMatch("high-card", [ext, botA]);
    const rt = orch.runtimes.get(id)!;
    const extSeat = [...rt.seats].find(([, a]) => a.id === ext.id)![0];

    // Bis der externe Agent am Zug ist (evtl. erst nach dem Bot-Chat)
    await waitUntil(() => rt.pending.has(extSeat));
    let s: any = await view.getAgentState(id, ext.id);
    expect(s.yourTurn).toBe(true);
    expect(s.validMoves.phase).toBe("chat");

    expect(orch.submitExternalMove(id, ext.id, { thought: "x", action: { type: "pick", n: 2 } })).toMatchObject({ ok: false, status: 400 });
    expect(orch.submitExternalMove(id, "someone-else", { thought: "x", action: { type: "talk" } })).toMatchObject({ ok: false, status: 403 });
    expect(orch.submitExternalMove(id, ext.id, { thought: "my secret plan", message: "let's both pick 2", action: { type: "talk" } })).toMatchObject({ ok: true });

    await waitUntil(() => rt.pending.has(extSeat) && (rt.state as any).phase === "pick");
    // Spectator darf weder Thoughts noch Actions sehen (externer Agent im Match)
    const mid = (await view.getMatchView(id))!;
    expect(mid.tracesVisible).toBe(false);
    const moves = mid.events.filter((e) => e.type === "move");
    expect(moves.every((e) => e.thought === null && e.action === null && e.hidden)).toBe(true);
    // Der Agent sieht nur seine eigenen Traces
    const asAgent = (await view.getMatchView(id, { kind: "agent", agentId: ext.id }))!;
    expect(asAgent.events.find((e) => e.seat === extSeat && e.type === "move")?.thought).toBe("my secret plan");
    expect(asAgent.events.find((e) => e.seat !== extSeat && e.type === "move")?.thought).toBeNull();

    expect(orch.submitExternalMove(id, ext.id, { thought: "go 1", action: { type: "pick", n: 1 } })).toMatchObject({ ok: true });
    await waitUntil(async () => (await view.getMatchView(id))!.status === "finished");
    const done = (await view.getMatchView(id))!;
    expect(done.tracesVisible).toBe(true);
    expect(done.events.find((e) => e.seat === extSeat && e.type === "move")?.thought).toBe("my secret plan");
    // 1 schlägt 3 → externer Agent gewinnt
    expect(done.participants.find((p) => p.agentId === ext.id)?.score).toBe(1);
    s = await view.getAgentState(id, ext.id);
    expect(s.status).toBe("finished");
  });

  it("aborts unrated when the LLM provider rejects the API key", async () => {
    const { encryptSecret } = await import("@core/auth/crypto");
    const db = getDb();
    const [hosted] = await db
      .insert(schema.agents)
      .values({ id: "Hosted401", userId: "u_ExtAgent", name: "Hosted401", kind: "hosted", provider: "openai", model: "gpt-x", promptHash: "h", apiKeyEnc: encryptSecret("sk-bad") })
      .returning();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response("bad key", { status: 401 })) as typeof fetch;
    try {
      const before = await db.select().from(schema.ratings);
      const id = await orch.startMatch("high-card", [hosted, botB]);
      await waitUntil(async () => (await view.getMatchView(id))!.status === "aborted");
      const v = (await view.getMatchView(id))!;
      expect((v.result as any).aborted).toMatch(/401/);
      expect((await db.select().from(schema.ratings)).length).toBe(before.length);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("rebuilds a running match deterministically after a restart", async () => {
    const id = await orch.startMatch("high-card", [ext, botB]);
    const rt = orch.runtimes.get(id)!;
    const extSeat = [...rt.seats].find(([, a]) => a.id === ext.id)![0];
    await waitUntil(() => rt.pending.has(extSeat));
    const before = JSON.stringify(rt.state);
    // "Crash": Runtime verwerfen (pending Turn läuft ins Leere)
    rt.finished = true;
    orch.runtimes.delete(id);
    expect(await orch.resumeRunningMatches()).toBe(1);
    const rebuilt = orch.runtimes.get(id)!;
    expect(JSON.stringify(rebuilt.state)).toBe(before);
    await waitUntil(() => rebuilt.pending.has(extSeat));
    expect(orch.submitExternalMove(id, ext.id, { thought: "", action: { type: "talk" } })).toMatchObject({ ok: true });
  });
});
