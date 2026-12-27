import { describe, expect, it } from "vitest";

import { beltPlane, offersBelts, offersVibrations } from "./kinds";

describe("beltPlane", () => {
  it.each([
    ["corexy", "xy"],
    ["limited_corexy", "xy"],
    ["corexz", "xz"],
    ["limited_corexz", "xz"],
    ["hybrid_corexz", null],
    ["cartesian", null],
    [null, null],
    [undefined, null],
  ])("%s is %s", (kinematics, plane) => {
    expect(beltPlane(kinematics)).toBe(plane);
    expect(offersBelts(kinematics)).toBe(plane !== null);
  });
});

describe("offersVibrations", () => {
  it.each([
    ["cartesian", true],
    ["limited_cartesian", true],
    ["corexy", true],
    ["limited_corexy", true],
    ["corexz", true],
    ["limited_corexz", true],
    ["delta", false],
    ["", false],
    [null, false],
    [undefined, false],
  ])("%s is %s", (kinematics, offered) => {
    expect(offersVibrations(kinematics)).toBe(offered);
  });
});
