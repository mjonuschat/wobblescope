import type { TestKind } from "@/lib/generated/TestKind";

/** The plane the two belts move in, for the kinematics whose belts a belt test can tell apart. */
export function beltPlane(kinematics: string | null | undefined): "xy" | "xz" | null {
  if (kinematics === "corexy" || kinematics === "limited_corexy") return "xy";
  if (kinematics === "corexz" || kinematics === "limited_corexz") return "xz";
  return null;
}

export const offersBelts = (kinematics: string | null | undefined) => beltPlane(kinematics) !== null;

const VIBRATIONS_KINEMATICS = [
  "cartesian",
  "limited_cartesian",
  "corexy",
  "limited_corexy",
  "corexz",
  "limited_corexz",
];

export const offersVibrations = (kinematics: string | null | undefined) =>
  VIBRATIONS_KINEMATICS.includes(kinematics ?? "");

export const KIND_TITLES: Record<TestKind, string> = {
  axes: "Input shaper",
  belts: "Belts",
  axes_map: "Axes map calibration",
  vibrations: "Vibrations profile",
};

/** The run page that shows a test of each kind. */
export const KIND_PAGES = {
  axes: "/run/shaper",
  belts: "/run/belts",
  axes_map: "/run/axes-map",
  vibrations: "/run/vibrations",
} as const satisfies Record<TestKind, string>;
