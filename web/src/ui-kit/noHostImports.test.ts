import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const kit = import.meta.dirname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return files(full);
    return /\.(?:tsx?|css)$/.test(name) ? [full] : [];
  });
}

describe("ui-kit imports", () => {
  it("no_kit_file_imports_through_the_host_alias", () => {
    const found = files(kit)
      .filter((file) => file !== import.meta.filename)
      .filter((file) => /from\s+["']@\//.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(kit, file));
    expect(found).toEqual([]);
  });
});
