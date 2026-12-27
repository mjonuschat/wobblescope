import { describe, expect, it } from "vitest";

import { twoAxisMeta, xzBeltsMeta } from "@/test/fixtures";

import { AB_BELTS, beltNames } from "./beltNames";

describe("beltNames", () => {
  it("names the belts of a CoreXZ session X and Z, also with only one of them", () => {
    const xz = { a: "X", b: "Z", aAxis: "1,0,1", bAxis: "-1,0,1" };
    expect(beltNames(xzBeltsMeta())).toEqual(xz);
    expect(beltNames(xzBeltsMeta([[-1, 0, 1]]))).toEqual(xz);
  });

  it("names every other session's belts A and B", () => {
    expect(beltNames(twoAxisMeta())).toBe(AB_BELTS);
    expect(beltNames(xzBeltsMeta([[1, -1, 0]]))).toBe(AB_BELTS);
    expect(AB_BELTS).toEqual({ a: "A", b: "B", aAxis: "1,-1", bAxis: "1, 1" });
  });
});
