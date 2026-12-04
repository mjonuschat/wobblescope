import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const src = import.meta.dirname;
// The kit's old homes: the local copy under the host alias, and shadcn's default `components/ui`.
const LOCAL_KIT_IMPORT = /["'`]@\/(?:ui-kit|components\/ui)(?:\/|["'`])/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "wasm" ? [] : sourceFiles(full);
    return /\.(?:tsx?|css)$/.test(name) ? [full] : [];
  });
}

it("the_app_has_no_local_copy_of_a_kit_module", () => {
  const importers = sourceFiles(src)
    .filter((file) => file !== import.meta.filename)
    .filter((file) => LOCAL_KIT_IMPORT.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(src, file));

  expect(existsSync(path.join(src, "ui-kit"))).toBe(false);
  expect(importers).toEqual([]);
});
