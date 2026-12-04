import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = import.meta.dirname;
const SKIP_DIRS = new Set(["ui-kit", "wasm", "generated"]);
const BANNED = /\btransition-all\b|\banimate-(?:pulse|ping|bounce)\b|\bhover:scale-/g;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return SKIP_DIRS.has(name) ? [] : sources(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

describe("motion in the product code", () => {
  it("never animates everything, loops for no reason or scales on hover", () => {
    const found = sources(src).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(BANNED)].map((m) => `${path.relative(src, file)}: ${m[0]}`),
    );
    expect(found).toEqual([]);
  });
});
