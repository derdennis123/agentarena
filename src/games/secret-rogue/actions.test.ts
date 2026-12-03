import { describe, expect, it } from "vitest";
import { actionSchema } from "./actions";

describe("secret-rogue action schema", () => {
  it("normalizes casing from LLMs", () => {
    expect(actionSchema.parse({ type: "Vote", vote: "yes" })).toEqual({ type: "vote", vote: "YES" });
    expect(actionSchema.parse({ type: "NOMINATE", target: "P3" })).toEqual({ type: "nominate", target: "p3" });
    expect(actionSchema.parse({ type: "claim", patches: "2" })).toEqual({ type: "claim", patches: 2 });
  });
  it("still rejects garbage", () => {
    expect(actionSchema.safeParse({ type: "vote", vote: "maybe" }).success).toBe(false);
    expect(actionSchema.safeParse({ type: "nominate", target: "everyone" }).success).toBe(false);
  });
});
