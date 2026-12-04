import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { sources } from "./test/sources";

const src = import.meta.dirname;
const SKIP_DIRS = new Set(["wasm", "generated", "test"]);
// Colors that encode data or sit on a heatmap.
const ALLOWED = new Set(["components/charts/colormaps.ts"]);
const ACCEPT = (name: string) => /(Option|options|trace|colors|AxesMapPlot)\.(ts|tsx)$/.test(name);
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

describe("chart colors in the product code", () => {
  it("come from the theme: no color literal in the chart builders", () => {
    const files = sources(src, SKIP_DIRS, ACCEPT);
    expect(files.length).toBeGreaterThan(0);
    const found = files
      .filter((file) => !ALLOWED.has(path.relative(src, file)))
      .filter((file) => LITERAL.test(readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")))
      .map((file) => path.relative(src, file));
    expect(found).toEqual([]);
  });
});
