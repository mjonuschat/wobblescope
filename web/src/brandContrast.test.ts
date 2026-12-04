import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrast, contrastPairs } from "./ui-kit/test/contrast";
import { loadTokens, resolve } from "./ui-kit/test/tokens";

const { dark, light } = loadTokens(readFileSync(path.resolve(import.meta.dirname, "brand.css"), "utf8"));

describe.each([
  ["light", light],
  ["dark", dark],
] as const)("Wobblescope %s theme contrast", (_, vars) => {
  it.each(contrastPairs)("%s on %s reaches %s:1", (fg, bg, min) => {
    const ratio = contrast(resolve(vars, fg), resolve(vars, bg));
    expect(ratio, `${fg} on ${bg} is ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(min);
  });
});
