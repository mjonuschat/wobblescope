import { describe, expect, it } from "vitest";

import { closure, findEntry, mainEntry, manifestDeps, staticImports } from "./check-export-size.mjs";

describe("staticImports", () => {
  it("finds minified, spaced and side-effect static imports", () => {
    const code = `import{a}from"./a.js";import { b } from './b.js';import"./c.js";`;
    expect(staticImports(code).sort()).toEqual(["./a.js", "./b.js", "./c.js"]);
  });

  it("skips dynamic imports and import.meta", () => {
    const code = `const lazy = import("./lazy.js");console.log(import.meta.url);`;
    expect(staticImports(code)).toEqual([]);
  });
});

describe("manifestDeps", () => {
  it("reads the preload manifest list", () => {
    const code = `const d=(m.f||(m.f=["./a.js","./b.css"]))=>i.map(i=>d[i]);`;
    expect(manifestDeps(code)).toEqual(["./a.js", "./b.css"]);
  });

  it("returns no deps without a manifest", () => {
    expect(manifestDeps(`export const x = 1;`)).toEqual([]);
  });
});

describe("findEntry", () => {
  it("finds the hashed export chunk", () => {
    expect(findEntry(["index-abc.js", "exportReport-Xy1.js"])).toBe("exportReport-Xy1.js");
  });

  it("throws without exactly one export chunk", () => {
    expect(() => findEntry(["index-abc.js"])).toThrow();
    expect(() => findEntry(["exportReport-a.js", "exportReport-b.js"])).toThrow();
  });
});

describe("mainEntry", () => {
  it("finds the shell script chunk", () => {
    const html = `<script type="module" crossorigin src="./assets/index-abc.js"></script>`;
    expect(mainEntry(html)).toBe("index-abc.js");
  });
});

describe("closure", () => {
  it("walks the entry manifest and transitive static imports without revisiting", () => {
    const files = new Map([
      ["exportReport-x.js", `import{a}from"./shell.js";const d=(m.f||(m.f=["./lib.js"]))=>0;`],
      ["shell.js", `import"./shared.js";`],
      ["lib.js", `import"./shared.js";`],
      ["shared.js", `export const x = 1;`],
      ["other.js", `import"./shared.js";`],
    ]);
    expect(closure("exportReport-x.js", files).sort()).toEqual([
      "exportReport-x.js",
      "lib.js",
      "shared.js",
      "shell.js",
    ]);
  });
});
