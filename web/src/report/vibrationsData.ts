import { formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { VibrationsResult } from "@/lib/generated/VibrationsResult";
import { at, round1 } from "@/pages/session/vibrations/VibrationsSummary";

import { buildMotors, type MotorTable, type ReportField } from "./reportData";

export interface RangeEntry {
  number: number;
  /** "2.0 to 30.0 mm/s" or "79 to 92°" */
  text: string;
}

export interface VibrationsReportData {
  title: string;
  stem: string;
  /** "Vibrations profile · 2026-12-07 10:15:00 · buster · Klipper v0.13.0-827" */
  subtitle: string;
  /** Positional, 3 per row: Size, Speed, Kinematics, Acceleration, Travel speed, Z height. */
  settings: (ReportField | null)[];
  /** "adxl345" | "All chips: a and b" | "a" */
  chip: string;
  motors: MotorTable | null;
  /** Empty: the strip says "No recommended speed ranges were found." */
  speedRanges: RangeEntry[];
  angleRanges: RangeEntry[];
  result: VibrationsResult;
  kinematics: string;
  angularStep: number | null;
  maxFreq: number;
  /** "symmetry 81.8%" or "symmetry not available" */
  symmetry: string;
  /** "Motor frequency profile (ω0 240 Hz, ζ 0.053)" or "Motor frequency profile" */
  motorHeading: string;
  /** The report's wording when `result.motor` is null. */
  motorNote: string | null;
  footer: { left: string; right: string };
}

export interface VibrationsReportInput {
  meta: SessionMeta;
  /** The shown result: a chip's or the worst case. */
  result: VibrationsResult;
  /** The chips in the all-chips result: those with a result that are not excluded. */
  chips: string[];
  /** Null = all chips added together. */
  shownChip: string | null;
  maxFreq: number;
  exportedAt: Date;
}

/** "Vibrations profile · <created> · <printer> · Klipper <version>", leaving out missing parts. */
function buildSubtitle(meta: SessionMeta): string {
  const parts = ["Vibrations profile", formatTime(meta.created_at)];
  if (meta.printer?.name) parts.push(meta.printer.name);
  if (meta.printer?.klipper_version) parts.push(`Klipper ${meta.printer.klipper_version}`);
  return parts.join(" · ");
}

/** "CoreXY", "Limited CoreXY", "Cartesian", or the kinematics as recorded. */
function displayKinematics(kinematics: string): string {
  switch (kinematics) {
    case "corexy":
      return "CoreXY";
    case "limited_corexy":
      return "Limited CoreXY";
    case "cartesian":
      return "Cartesian";
    default:
      return kinematics;
  }
}

/**
 * The settings grid in its fixed positions: Size, Speed, Kinematics, Acceleration, Travel speed,
 * Z height. Null throughout when the session recorded no vibrations run.
 */
function buildSettings(meta: SessionMeta, analysedUpTo: number | null): (ReportField | null)[] {
  const run = meta.vibrations_run;
  if (run === null) return [null, null, null, null, null, null];
  const range = `${run.min_speed} to ${run.max_speed} mm/s in ${run.speed_increment} mm/s steps`;
  const speed = analysedUpTo === null ? range : `${range} (analysed up to ${round1(analysedUpTo)} mm/s)`;
  return [
    { label: "Size", value: `${run.size} mm` },
    { label: "Speed", value: speed },
    { label: "Kinematics", value: displayKinematics(run.kinematics) },
    { label: "Acceleration", value: `${run.accel} mm/s²` },
    { label: "Travel speed", value: `${run.travel_speed} mm/s` },
    { label: "Z height", value: `${run.z_height} mm` },
  ];
}

/** The shown chip, or every chip added together: "All chips: a and b", "All chips: a, b and c". */
function buildChip(chips: string[], shownChip: string | null): string {
  if (shownChip !== null || chips.length <= 1) return shownChip ?? chips[0] ?? "";
  if (chips.length === 2) return `All chips: ${chips[0]} and ${chips[1]}`;
  return `All chips: ${chips.slice(0, -1).join(", ")} and ${chips[chips.length - 1]}`;
}

/** Speeds print with one decimal; the zone helpers keep the ends on the grid. */
function speedText(speeds: number[], start: number, end: number): string {
  return `${round1(at(speeds, start)).toFixed(1)} to ${round1(at(speeds, end)).toFixed(1)} mm/s`;
}

/** Whole degrees print without a decimal, fractions with one. */
function angleText(angles: number[], start: number, end: number): string {
  const format = (value: number) => {
    const rounded = round1(value);
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  };
  return `${format(at(angles, start))} to ${format(at(angles, end))}°`;
}

function buildSpeedRanges(result: VibrationsResult): RangeEntry[] {
  return result.good_speeds.map((zone, index) => ({
    number: index + 1,
    text: speedText(result.speeds, zone.start, zone.end - 1),
  }));
}

function buildAngleRanges(result: VibrationsResult): RangeEntry[] {
  return result.good_angles.map((zone, index) => ({
    number: index + 1,
    text: angleText(result.angles, zone.start, zone.end - 1),
  }));
}

/** "symmetry 87.7%", or the page's fallback when the score cannot be computed. */
function buildSymmetry(result: VibrationsResult): string {
  return result.symmetry === null ? "symmetry not available" : `symmetry ${result.symmetry.toFixed(1)}%`;
}

/** A whole Hertz prints without a decimal, a fraction with one. */
function formatFrequency(hz: number): string {
  return Number.isInteger(hz) ? String(hz) : hz.toFixed(1);
}

/**
 * The motor heading with the resonance frequency and, when found, the damping ratio. Without a
 * motor profile the heading stays plain and the cell draws `motorNote` instead of a chart.
 */
function buildMotor(
  shownChip: string | null,
  result: VibrationsResult,
): Pick<VibrationsReportData, "motorHeading" | "motorNote"> {
  const motor = result.motor;
  if (motor === null) {
    return {
      motorHeading: "Motor frequency profile",
      motorNote:
        shownChip === null
          ? "No motor resonance profile for all chips; pick a chip to see its profile"
          : "The motor resonance was not found",
    };
  }
  const damping = motor.zeta === null ? "" : `, ζ ${motor.zeta.toFixed(3)}`;
  return { motorHeading: `Motor frequency profile (ω0 ${formatFrequency(motor.fr)} Hz${damping})`, motorNote: null };
}

export function buildVibrationsReport(input: VibrationsReportInput): VibrationsReportData {
  const { meta, result, chips, shownChip, maxFreq, exportedAt } = input;

  const title = meta.name ?? meta.id;
  const settings = buildSettings(meta, result.analysed_up_to);
  // A session served by a daemon built before `motors` existed has no such field.
  const motors = buildMotors(meta.motors ?? []);

  return {
    title,
    stem: title,
    subtitle: buildSubtitle(meta),
    settings,
    chip: buildChip(chips, shownChip),
    motors,
    speedRanges: buildSpeedRanges(result),
    angleRanges: buildAngleRanges(result),
    result,
    kinematics: meta.vibrations_run?.kinematics ?? "",
    angularStep: meta.vibrations_run?.angular_step ?? null,
    maxFreq,
    symmetry: buildSymmetry(result),
    ...buildMotor(shownChip, result),
    footer: { left: `Wobblescope ${BUILD_VERSION}`, right: `Exported ${formatTime(exportedAt.toISOString())}` },
  };
}
