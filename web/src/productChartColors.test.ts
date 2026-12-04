import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = import.meta.dirname;
const SKIP_DIRS = new Set(["ui-kit", "wasm", "generated", "test"]);
// Colors that encode data or sit on a heatmap.
const ALLOWED = new Set(["components/charts/colormaps.ts"]);
const LITERAL = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return SKIP_DIRS.has(name) ? [] : sources(full);
    return /(Option|options|trace|colors|AxesMapPlot)\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe("chart colors in the product code", () => {
  it("come from the theme: no color literal in the chart builders", () => {
    const found = sources(src)
      .filter((file) => !ALLOWED.has(path.relative(src, file)))
      .filter((file) => LITERAL.test(readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")))
      .map((file) => path.relative(src, file));
    expect(found).toEqual([]);
  });
});
