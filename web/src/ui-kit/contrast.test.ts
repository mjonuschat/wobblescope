import { describe, expect, it } from "vitest";

import { contrast, contrastPairs } from "./test/contrast";
import { loadTokens, readBrandFixture, resolve } from "./test/tokens";

const { dark, light } = loadTokens(readBrandFixture());

describe("contrast helper", () => {
  it("measures black on white as 21:1 and a mid grey on white below 4.5:1", () => {
    expect(contrast("oklch(1 0 0)", "oklch(0 0 0)")).toBeCloseTo(21, 0);
    expect(contrast("oklch(0.7 0 0)", "oklch(1 0 0)")).toBeLessThan(4.5);
  });
});

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("%s theme contrast", (_, vars) => {
  it.each(contrastPairs)("%s on %s reaches %s:1", (fg, bg, min) => {
    const ratio = contrast(resolve(vars, fg), resolve(vars, bg));
    expect(ratio, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
  });
});
