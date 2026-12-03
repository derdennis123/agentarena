import { z } from "zod";

export const cardSchema = z.enum(["PATCH", "CHAOS"]);
export type Card = z.infer<typeof cardSchema>;
export const teamSchema = z.enum(["ALIGNED", "MISALIGNED"]);
export type TeamClaim = z.infer<typeof teamSchema>;
const seat = z.string().regex(/^p[0-9]$/, 'seat id like "p3"');

const strictActionSchema = z.discriminatedUnion("type", [
  /** Lead Engineer nominates a Reviewer. */
  z.object({ type: z.literal("nominate"), target: seat }),
  /** One public statement per player before the vote. */
  z.object({ type: z.literal("discuss") }),
  /** Simultaneous, revealed after everyone voted. */
  z.object({ type: z.literal("vote"), vote: z.enum(["YES", "NO"]) }),
  /** Lead secretly discards one of the 3 drawn commits. */
  z.object({ type: z.literal("discard"), card: cardSchema }),
  /** Reviewer secretly merges one of the 2 remaining commits. */
  z.object({ type: z.literal("enact"), card: cardSchema }),
  /** Public, structured claim about how many Safety Patches you saw. */
  z.object({ type: z.literal("claim"), patches: z.number().int().min(0).max(3) }),
  /** Executive powers of the Lead Engineer. */
  z.object({ type: z.literal("audit"), target: seat }),
  z.object({ type: z.literal("report"), claimedTeam: teamSchema }),
  z.object({ type: z.literal("shutdown"), target: seat }),
]);
export type Action = z.infer<typeof strictActionSchema>;

/** LLMs often vary casing ("Vote", "yes", "P3"). Normalize before strict validation. */
function normalize(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const a = { ...(raw as Record<string, unknown>) };
  if (typeof a.type === "string") a.type = a.type.trim().toLowerCase();
  for (const k of ["vote", "card", "claimedTeam"]) if (typeof a[k] === "string") a[k] = (a[k] as string).trim().toUpperCase();
  if (typeof a.target === "string") a.target = a.target.trim().toLowerCase();
  if (typeof a.patches === "string" && /^\d$/.test(a.patches.trim())) a.patches = Number(a.patches.trim());
  return a;
}

export const actionSchema: z.ZodType<Action> = z.preprocess(normalize, strictActionSchema) as unknown as z.ZodType<Action>;
