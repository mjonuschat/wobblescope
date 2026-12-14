import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";
import type { AxisState } from "@/lib/generated/AxisState";
import type { ConfigCheck } from "@/lib/generated/ConfigCheck";
import type { NoiseVerdict } from "@/lib/generated/NoiseVerdict";
import type { QualityStatus } from "@/lib/generated/QualityStatus";
import type { Tone } from "@/components/StatusDots";

const NOISE_WORDS: Record<NoiseVerdict, string> = { Fine: "OK", High: "High", TooHigh: "Too high" };

export const STATE_WORDS: Record<AxisState, string> = {
  measured: "Measured",
  virtual: "Inferred",
  not_determined: "not determined",
};

export const CONFIG_WORDS: Record<ConfigCheck, string> = {
  already_correct: "matches the detected map",
  does_not_match: "differs from the detected map",
};

export const QUALITY_WORDS: Record<QualityStatus, { word: string; tone: Tone }> = {
  Ok: { word: "Good", tone: "ok" },
  Warning: { word: "Warning", tone: "warn" },
  Error: { word: "Error", tone: "error" },
};

/** The map Klipper uses for a chip with no `axes_map` set. */
export const DEFAULT_MAP = "x, y, z";

export const degrees = (value: number) => `${value.toFixed(1)}°`;

/** A chip axis as the map writes it, with its sign: `-z`. */
export function chipAxisText(match: AxisMatch): string {
  return match.chip_axis === null ? "" : `${match.negative ? "-" : ""}${match.chip_axis.toLowerCase()}`;
}

export function positionText(position: [number, number, number] | null): string {
  if (!position) return "Not recorded";
  const [x, y, z] = position;
  return `X: ${x}, Y: ${y}, Z: ${z}`;
}

/** An axes map written one way wherever it is shown: `x, -y, -z`. Klipper's own spelling is `x,-y,-z`. */
export function formatMap(map: string): string {
  return map
    .split(",")
    .map((part) => part.trim())
    .join(", ");
}

export function noiseText(result: AxesMapResult): string {
  return `${result.noise.toFixed(0)} mm/s² (${NOISE_WORDS[result.noise_verdict]})`;
}
