import { describe, expect, it } from "vitest";

import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Selection } from "@/lib/generated/Selection";

import { recommendedChips } from "./recommendedChips";

const axis = (a: "X" | "Y", over: Partial<AxisSelection>): AxisSelection => ({
  axis: a,
  chip: null,
  pick: { name: "mzv", freq: 50 },
  contributors: [],
  snippet: "s",
  unavailable: null,
  ...over,
});

const selection = (over: Partial<Selection>): Selection => ({
  profile: "balanced",
  choice: "combined",
  best_y: null,
  axes: [],
  ...over,
});

describe("recommendedChips", () => {
  it("names every contributor of Combined once", () => {
    expect(
      recommendedChips(
        selection({ axes: [axis("X", { contributors: ["a", "b"] }), axis("Y", { contributors: ["b", "c"] })] }),
      ),
    ).toEqual(["a", "b", "c"]);
  });

  it("names the chip Best Y chose, when there is one", () => {
    expect(recommendedChips(selection({ choice: "best_y", best_y: "b" }))).toEqual(["b"]);
    expect(recommendedChips(selection({ choice: "best_y" }))).toEqual([]);
  });

  it("names a chosen chip only when an axis has a pick from it", () => {
    const choice = { chip: "a" };
    expect(recommendedChips(selection({ choice, axes: [axis("X", { chip: "a" })] }))).toEqual(["a"]);
    expect(
      recommendedChips(
        selection({ choice, axes: [axis("X", { chip: "a", pick: null, unavailable: "no_such_chip" })] }),
      ),
    ).toEqual([]);
  });

  it("names none while there is no selection", () => {
    expect(recommendedChips(null)).toEqual([]);
  });
});
