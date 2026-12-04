import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const kit = import.meta.dirname;
// Any quoted string that starts with the host alias: static, side-effect and dynamic imports, mocks, CSS @import.
const HOST_ALIAS = /["'`]@\//;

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
      .filter((file) => HOST_ALIAS.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(kit, file));
    expect(found).toEqual([]);
  });

  it.each([
    ['import { a } from "@/x";'],
    ["import { a } from '@/x';"],
    ['import "@/x";'],
    ['const m = await import("@/x");'],
    ['vi.mock("@/x", () => ({}));'],
    ['await vi.importActual("@/x");'],
    ['@import "@/x.css";'],
  ])("host_alias_matcher_catches %s", (sample) => {
    expect(HOST_ALIAS.test(sample)).toBe(true);
  });

  it("host_alias_matcher_ignores_relative_and_scoped_packages", () => {
    expect(HOST_ALIAS.test('import { a } from "./x";')).toBe(false);
    expect(HOST_ALIAS.test('import { a } from "@base-ui/react";')).toBe(false);
  });
});
