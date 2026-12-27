import type { SessionMeta } from "@/lib/generated/SessionMeta";

/** What the two belts of a comparison are called, and the axis each one is shaken along. */
export interface BeltNames {
  a: "A" | "X";
  b: "B" | "Z";
  aAxis: string;
  bAxis: string;
}

/** The belts of a CoreXY printer, as Shake&Tune names them. */
export const AB_BELTS: BeltNames = { a: "A", b: "B", aAxis: "1,-1", bAxis: "1, 1" };

const XZ_BELTS: BeltNames = { a: "X", b: "Z", aAxis: "1,0,1", bAxis: "-1,0,1" };

/** A CoreXZ session is one with a segment along a diagonal of X and Z. */
export function beltNames(meta: SessionMeta): BeltNames {
  const alongXz = meta.segments.some((segment) => {
    if (typeof segment.axis !== "object" || !("Vector" in segment.axis)) return false;
    const [x, y, z] = segment.axis.Vector;
    return Math.abs(x) === 1 && y === 0 && z === 1;
  });
  return alongXz ? XZ_BELTS : AB_BELTS;
}
