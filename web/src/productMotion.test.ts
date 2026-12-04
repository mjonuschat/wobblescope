import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { sources } from "./test/sources";

const src = import.meta.dirname;
const SKIP_DIRS = new Set(["wasm", "generated"]);
const BANNED = /\btransition-all\b|\banimate-(?:pulse|ping|bounce)\b|\bhover:scale-/g;

const ACCEPT = (name: string) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name);

describe("motion in the product code", () => {
  it("never animates everything, loops for no reason or scales on hover", () => {
    const files = sources(src, SKIP_DIRS, ACCEPT);
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(BANNED)].map((m) => `${path.relative(src, file)}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });
});
