import type { BeltImbalance } from "@/lib/generated/BeltImbalance";

/** One sentence on how unequal the belts' power is; the score is only scaled when it was found. */
export function imbalanceText({ state, figure, lo_hz, hi_hz, stronger }: BeltImbalance): string {
  if (state === "Unavailable") return "Level balance unavailable. The health score is not scaled.";
  if (state === "NoneFound" || stronger === null)
    return "No sustained imbalance found. The health score is not scaled.";
  const weaker = stronger === "A" ? "B" : "A";
  const range = `${Math.round(lo_hz)} to ${Math.round(hi_hz)} Hz`;
  if (figure <= 0) return `There is no power in belt ${weaker} in most of this range, ${range}`;
  return `Belt ${stronger} has a median of ${(1 / figure).toFixed(1)}x belt ${weaker}'s power from ${range}`;
}
