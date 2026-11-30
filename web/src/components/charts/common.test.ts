import { describe, expect, it } from "vitest";

import { interp } from "./common";

describe("interp", () => {
  it("returns the samples themselves at the knots", () => {
    expect(interp([4, 6, 8], [2, 6, 10], 4)).toBe(2);
    expect(interp([4, 6, 8], [2, 6, 10], 6)).toBe(6);
  });

  it("interpolates linearly between samples", () => {
    expect(interp([4, 6], [2, 6], 5)).toBe(4);
  });

  it("holds the end samples outside the range", () => {
    expect(interp([4, 6], [2, 6], 2)).toBe(2);
    expect(interp([4, 6], [2, 6], 9)).toBe(6);
  });
});
