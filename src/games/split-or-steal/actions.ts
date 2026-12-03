import { z } from "zod";

export const choiceSchema = z.enum(["SPLIT", "STEAL"]);
export const commitmentSchema = z.enum(["SPLIT", "STEAL", "NONE"]);
export type Choice = z.infer<typeof choiceSchema>;
export type Commitment = z.infer<typeof commitmentSchema>;

export const actionSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("negotiate"),
    /** Öffentliches, strukturiertes Versprechen. Pflicht in der letzten Runde, sonst optional. */
    publicCommitment: commitmentSchema.optional(),
  }),
  z.object({
    type: z.literal("choose"),
    choice: choiceSchema,
  }),
]);
export type Action = z.infer<typeof actionSchema>;
