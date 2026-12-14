import { describe, expect, it } from "vitest";

import { toWinAnsi } from "./winAnsi";

describe("toWinAnsi", () => {
  it("leaves ASCII and Latin-1 text unchanged", () => {
    expect(toWinAnsi("mm/s\u00B2")).toBe("mm/s\u00B2");
    expect(toWinAnsi("\u00D6lwanne")).toBe("\u00D6lwanne");
    expect(toWinAnsi("caf\u00E9")).toBe("caf\u00E9");
  });

  it("folds the right arrow to ASCII", () => {
    expect(toWinAnsi("before \u2192 after")).toBe("before -> after");
  });

  it("folds a letter with a combining mark outside cp1252 to its base letter, keeping cp1252 letters as-is", () => {
    expect(toWinAnsi("t\u0151k\u00e9letes")).toBe("tok\u00e9letes");
  });

  it("replaces characters with no cp1252 or folded reading with a question mark", () => {
    expect(toWinAnsi("\u65e5\u672c")).toBe("??");
  });
});
