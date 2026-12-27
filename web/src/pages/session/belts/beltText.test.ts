import { describe, expect, it } from "vitest";

import type { BeltImbalance } from "@/lib/generated/BeltImbalance";

import { imbalanceText } from "./beltText";

describe("imbalanceText", () => {
  it("names the stronger belt with its median ratio and range when found", () => {
    const imbalance: BeltImbalance = { state: "Found", figure: 0.5, lo_hz: 115, hi_hz: 145, stronger: "B" };
    expect(imbalanceText(imbalance)).toBe("Belt B has a median of 2.0x belt A's power from 115 to 145 Hz");
  });

  it("matches the report's Found sentence for belt A", () => {
    const imbalance: BeltImbalance = { state: "Found", figure: 1 / 1.2, lo_hz: 35, hi_hz: 65, stronger: "A" };
    expect(imbalanceText(imbalance)).toBe("Belt A has a median of 1.2x belt B's power from 35 to 65 Hz");
  });

  it("says no sustained imbalance was found", () => {
    const imbalance: BeltImbalance = { state: "NoneFound", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null };
    expect(imbalanceText(imbalance)).toBe("No sustained imbalance found. The health score is not scaled.");
  });

  it("says the level balance is unavailable", () => {
    const imbalance: BeltImbalance = { state: "Unavailable", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null };
    expect(imbalanceText(imbalance)).toBe("Level balance unavailable. The health score is not scaled.");
  });

  it("says the weaker belt has no power when the figure is zero", () => {
    const imbalance: BeltImbalance = { state: "Found", figure: 0, lo_hz: 115, hi_hz: 145, stronger: "B" };
    expect(imbalanceText(imbalance)).toBe("There is no power in belt A in most of this range, 115 to 145 Hz");
  });

  it("names the X and Z belts of a CoreXZ printer", () => {
    const xz = { a: "X", b: "Z", aAxis: "1,0,1", bAxis: "-1,0,1" } as const;
    const found: BeltImbalance = { state: "Found", figure: 0.5, lo_hz: 35, hi_hz: 65, stronger: "B" };
    expect(imbalanceText(found, xz)).toBe("Belt Z has a median of 2.0x belt X's power from 35 to 65 Hz");
    expect(imbalanceText({ ...found, figure: 0 }, xz)).toBe(
      "There is no power in belt X in most of this range, 35 to 65 Hz",
    );
  });
});
