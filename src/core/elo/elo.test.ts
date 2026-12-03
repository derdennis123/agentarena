import { describe, expect, it } from "vitest";
import { computeDeltas, expected, outcomeOf } from "./elo";

describe("elo", () => {
  it("expected is symmetric", () => {
    expect(expected(1200, 1200)).toBeCloseTo(0.5);
    expect(expected(1400, 1200) + expected(1200, 1400)).toBeCloseTo(1);
  });

  it("1v1 winner gains, loser loses equally at equal games", () => {
    const d = computeDeltas(
      [
        { seat: "p0", elo: 1200, games: 50, placement: 1 },
        { seat: "p1", elo: 1200, games: 50, placement: 2 },
      ],
      false,
    );
    expect(d.p0).toBeCloseTo(10);
    expect(d.p1).toBeCloseTo(-10);
  });

  it("draw between equals changes nothing", () => {
    const d = computeDeltas(
      [
        { seat: "p0", elo: 1200, games: 50, placement: 1 },
        { seat: "p1", elo: 1200, games: 50, placement: 1 },
      ],
      false,
    );
    expect(d.p0).toBeCloseTo(0);
  });

  it("team mode rates against opposing team average", () => {
    const d = computeDeltas(
      [
        { seat: "p0", elo: 1200, games: 50, placement: 1, team: "a" },
        { seat: "p1", elo: 1200, games: 50, placement: 1, team: "a" },
        { seat: "p2", elo: 1200, games: 50, placement: 2, team: "b" },
      ],
      true,
    );
    expect(d.p0).toBeGreaterThan(0);
    expect(d.p2).toBeLessThan(0);
  });

  it("outcome detection", () => {
    const ps = [
      { seat: "p0", elo: 0, games: 0, placement: 1 },
      { seat: "p1", elo: 0, games: 0, placement: 2 },
    ];
    expect(outcomeOf("p0", ps)).toBe("win");
    expect(outcomeOf("p1", ps)).toBe("loss");
  });
});
