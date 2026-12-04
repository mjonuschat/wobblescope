import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { sources } from "./test/sources";

const src = import.meta.dirname;
// The kit's old homes: the local copy under the host alias, and shadcn's default `components/ui`.
const SKIP_DIRS = new Set(["wasm"]);
const LOCAL_KIT_IMPORT = /["'`]@\/(?:ui-kit|components\/ui)(?:\/|["'`])/;

it("the_app_has_no_local_copy_of_a_kit_module", () => {
  const files = sources(src, SKIP_DIRS, (name) => /\.(?:tsx?|css)$/.test(name));
  expect(files.length).toBeGreaterThan(0);
  const importers = files
    .filter((file) => file !== import.meta.filename)
    .filter((file) => LOCAL_KIT_IMPORT.test(readFileSync(file, "utf8")))
    .map((file) => path.relative(src, file));

  expect(existsSync(path.join(src, "ui-kit"))).toBe(false);
  expect(importers).toEqual([]);
});
