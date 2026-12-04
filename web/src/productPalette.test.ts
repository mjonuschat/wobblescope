import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { sources } from "./test/sources";

const src = import.meta.dirname;
const SKIP_DIRS = new Set(["wasm", "generated", "test"]);
const PALETTE =
  /\b(?:text|bg|border|ring|fill|stroke|from|to|via|divide|outline|shadow)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone)-\d{2,3}\b|\b(?:text|bg|border)-(?:white|black)\b/g;

const ACCEPT = (name: string) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);

describe("theme tokens in the product code", () => {
  it("are the only colors in components: no raw Tailwind palette class", () => {
    const files = sources(src, SKIP_DIRS, ACCEPT);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(PALETTE)].map((m) => `${path.relative(src, file)}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });
});
