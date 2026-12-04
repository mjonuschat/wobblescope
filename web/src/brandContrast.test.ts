import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { contrast, contrastPairs } from "@mjonuschat/ui-kit/test/contrast";
import { loadTokens, readBrandFixture, resolve } from "@mjonuschat/ui-kit/test/tokens";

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

describe("brand.css and the kit's brand fixture", () => {
  it("declare the same accent variables, because the kit's chart fallbacks assume the fixture's accent", () => {
    const host = loadTokens(readFileSync(path.resolve(import.meta.dirname, "brand.css"), "utf8"));
    const fixture = loadTokens(readBrandFixture());
    for (const name of ["--brand", "--brand-ink", "--brand-foreground"]) {
      for (const theme of ["light", "dark"] as const) {
        expect(host[theme][name], `${name} (${theme}) differs from the kit's brand fixture: update the fixture`).toBe(
          fixture[theme][name],
        );
      }
    }
  });
});
