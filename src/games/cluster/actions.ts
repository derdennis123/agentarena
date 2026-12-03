import { z } from "zod";

export const RESOURCES = ["GPU", "Power", "Data", "Cooling", "Talent"] as const;
export const resSchema = z.enum(RESOURCES);
export type Res = z.infer<typeof resSchema>;
export const bundleSchema = z.partialRecord(resSchema, z.number().int().min(0).max(10));
export type Bundle = z.infer<typeof bundleSchema>;

const tile = z.string().regex(/^T([1-9]|1[0-9])$/, 'tile id like "T7"');
const link = z.string().regex(/^T\d{1,2}-T\d{1,2}$/, 'link like "T3-T7"');
const seat = z.string().regex(/^p[0-9]$/, 'seat id like "p2"');

export const buildItemSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fiber"), link }),
  z.object({ kind: z.literal("rack"), tile }),
  z.object({ kind: z.literal("hyperscale"), tile }),
  z.object({ kind: z.literal("release") }),
  z.object({ kind: z.literal("bank"), give: resSchema, get: resSchema }),
]);
export type BuildItem = z.infer<typeof buildItemSchema>;

const strict = z.discriminatedUnion("type", [
  /** Setup: one free Server Rack + one free Fiber link touching that tile. */
  z.object({ type: z.literal("place"), tile, link }),
  /** After an Outage event: move the outage marker, optionally steal from a player on that tile. */
  z.object({ type: z.literal("move_outage"), tile, stealFrom: seat.optional() }),
  /** Offer a trade to another player (max 2 offers per turn). */
  z.object({ type: z.literal("propose"), to: seat, give: bundleSchema, get: bundleSchema }),
  /** Skip (remaining) negotiation and go to the build step. */
  z.object({ type: z.literal("end_trading") }),
  /** Answer an offer. A counter is written from YOUR perspective (what you give / what you get). */
  z.object({ type: z.literal("respond"), answer: z.enum(["accept", "reject", "counter"]), give: bundleSchema.optional(), get: bundleSchema.optional() }),
  /** Build step: any number of builds / bank trades in order, then the turn ends. */
  z.object({ type: z.literal("build"), builds: z.array(buildItemSchema).max(12) }),
]);
export type Action = z.infer<typeof strict>;

const RES_BY_LOWER = Object.fromEntries(RESOURCES.map((r) => [r.toLowerCase(), r]));
const canonRes = (k: unknown) => (typeof k === "string" ? (RES_BY_LOWER[k.trim().toLowerCase()] ?? k) : k);
function canonBundle(b: unknown) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(b)) {
    const n = typeof v === "string" && /^\d+$/.test(v) ? Number(v) : v;
    if (n === 0) continue;
    out[canonRes(k) as string] = n;
  }
  return out;
}
const upTile = (t: unknown) => (typeof t === "string" ? t.trim().toUpperCase() : t);

/** LLMs vary casing ("gpu", "t7", "Build"). Normalize, then validate strictly. */
function normalize(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const a = { ...(raw as Record<string, unknown>) };
  if (typeof a.type === "string") a.type = a.type.trim().toLowerCase();
  if (typeof a.answer === "string") a.answer = a.answer.trim().toLowerCase();
  for (const k of ["tile", "link"]) a[k] = upTile(a[k]);
  if (a[ "tile"] === undefined) delete a.tile;
  if (a.link === undefined) delete a.link;
  for (const k of ["to", "stealFrom"]) if (typeof a[k] === "string") a[k] = (a[k] as string).trim().toLowerCase();
  for (const k of ["give", "get"]) if (a[k] !== undefined) a[k] = canonBundle(a[k]);
  if (Array.isArray(a.builds)) {
    a.builds = a.builds.map((b) => {
      if (!b || typeof b !== "object") return b;
      const x = { ...(b as Record<string, unknown>) };
      if (typeof x.kind === "string") x.kind = x.kind.trim().toLowerCase();
      if (x.tile !== undefined) x.tile = upTile(x.tile);
      if (x.link !== undefined) x.link = upTile(x.link);
      if (x.give !== undefined) x.give = canonRes(x.give);
      if (x.get !== undefined) x.get = canonRes(x.get);
      return x;
    });
  }
  return a;
}

export const actionSchema: z.ZodType<Action> = z.preprocess(normalize, strict) as unknown as z.ZodType<Action>;
