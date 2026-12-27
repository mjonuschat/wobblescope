import { effectiveSettings } from "@/pages/session/fit";
import { UNAVAILABLE_TEXT } from "@/pages/session/RecommendationPanel";
import { PROFILE_LABELS } from "@/pages/session/SelectionControls";
import { selectedRecommendation } from "@/pages/session/selectedRecommendation";
import { formatAccel, formatHz, formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { FitSettings } from "@/lib/generated/FitSettings";
import type { Mode } from "@/lib/generated/Mode";
import type { MotorSettings } from "@/lib/generated/MotorSettings";
import type { Pick as ShaperPick } from "@/lib/generated/Pick";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { SummedPsd } from "@/lib/generated/SummedPsd";
import type { SweepSettings } from "@/lib/generated/SweepSettings";

export interface ReportField {
  label: string;
  value: string;
}

/** `settings`' fixed grid is laid out this many cells to a row; see `settingsPart` in `reportHeader.ts`. */
export const PAIRS_PER_ROW = 3;

export interface ShaperRow {
  name: string;
  freq: string;
  vibrations: string;
  smoothing: string;
  maxAccel: string;
  picked: boolean;
  unfitted: boolean;
}

export type ReportChart =
  | { kind: "chip"; chip: ChipAnalysis; recommendation: Recommendation | null }
  // `peaks` are the contributing chip's, since a summed PSD has none of its own.
  | { kind: "summed"; summed: SummedPsd; recommendation: Recommendation | null; peaks: PsdPeaks | null };

export interface MotorTable {
  columns: { key: keyof MotorSettings; label: string }[];
  rows: string[][];
  autotune: boolean;
}

export interface ReportPick {
  axis: Axis;
  /** "X · Performance · adxl345" */
  context: string;
  /** "ZV at 50.0 Hz"; null when unavailable. */
  pick: string | null;
  /** "vibrations 2.8% · smoothing 0.067 mm · max accel 9700 mm/s² · ζ 0.078", or the unavailable text. */
  details: string;
}

export interface ReportAxis {
  axis: Axis;
  /** "Axis X frequency profile (ω0 49.9 Hz, ζ 0.078)" */
  heading: string;
  chart: ReportChart;
  pickedShaper: string | null;
  spectrogram: { chip: string; point: number; peaks: PsdPeaks | null } | null;
  maxFreq: number;
  rows: ShaperRow[];
  /** The page's text for why the axis has no shaper rows; set when `rows` is empty, else null. */
  note: string | null;
}

export interface ReportData {
  title: string;
  stem: string;
  /** "Resonance test · 2026-11-20 23:22 · buster · Klipper v0.13.0-827" */
  subtitle: string;
  /** Fixed positions: SCV, Max smoothing, Sweep, Accel per Hz, Mode, Analysed up to, Saved. Null where the source is missing; trailing empty rows are trimmed. */
  settings: (ReportField | null)[];
  motors: MotorTable | null;
  picks: ReportPick[];
  axes: ReportAxis[];
  footer: { left: string; right: string };
  /** A saved result showing an unsaved selection. */
  explored: boolean;
}

export interface ReportInput {
  meta: SessionMeta;
  axes: { axis: Axis; analysis: Analysis }[];
  selection: Selection;
  saved: { id: string; label: string | null; createdAt: string; daemonVersion: string; explored: boolean } | null;
  exportedAt: Date;
}

type MotorColumn = { key: keyof MotorSettings; label: string };

const STEPPER_COLUMN: MotorColumn = { key: "stepper", label: "Stepper" };
const DRIVER_COLUMN: MotorColumn = { key: "driver", label: "Driver" };
const RUN_CURRENT_COLUMN: MotorColumn = { key: "run_current", label: "Run" };
const MICROSTEPS_COLUMN: MotorColumn = { key: "microsteps", label: "µsteps" };

const AUTOTUNE_MOTOR_COLUMNS: MotorColumn[] = [
  STEPPER_COLUMN,
  DRIVER_COLUMN,
  { key: "motor", label: "Motor" },
  RUN_CURRENT_COLUMN,
  MICROSTEPS_COLUMN,
  { key: "tuning_goal", label: "Autotune" },
  { key: "voltage", label: "V" },
];

const PLAIN_MOTOR_COLUMNS: MotorColumn[] = [
  STEPPER_COLUMN,
  DRIVER_COLUMN,
  RUN_CURRENT_COLUMN,
  { key: "hold_current", label: "Hold" },
  MICROSTEPS_COLUMN,
];

function formatMotorValue(stepper: MotorSettings, key: keyof MotorSettings): string {
  const value = stepper[key];
  if (value === null) return "";
  switch (key) {
    case "run_current":
    case "hold_current":
      return `${(value as number).toFixed(2)} A`;
    case "microsteps":
      return String(Math.round(value as number));
    case "voltage":
      return Number.isInteger(value as number) ? String(value) : (value as number).toFixed(1);
    default:
      return String(value);
  }
}

/** The recorded settings of the steppers of `axes`, or null when none were recorded for them. */
export function buildMotors(
  motors: MotorSettings[],
  axes: readonly ("x" | "y" | "z")[] = ["x", "y"],
): MotorTable | null {
  const kept = motors
    .filter((m) => axes.some((axis) => m.stepper.startsWith(`stepper_${axis}`)))
    .sort((a, b) => a.stepper.localeCompare(b.stepper));
  if (kept.length === 0) return null;

  const autotune = kept.some((m) => m.motor !== null || m.tuning_goal !== null || m.voltage !== null);
  const columns = (autotune ? AUTOTUNE_MOTOR_COLUMNS : PLAIN_MOTOR_COLUMNS).filter((column) =>
    kept.some((m) => m[column.key] !== null),
  );
  const rows = kept.map((m) => columns.map((column) => formatMotorValue(m, column.key)));
  return { columns, rows, autotune };
}

/** "<label> · <created> · <printer> · Klipper <version>", leaving out missing parts. */
export function buildSubtitle(label: string, meta: SessionMeta): string {
  const parts = [label, formatTime(meta.created_at)];
  if (meta.printer?.name) parts.push(meta.printer.name);
  if (meta.printer?.klipper_version) parts.push(`Klipper ${meta.printer.klipper_version}`);
  return parts.join(" · ");
}

/** "Pulse", or "Sweeping" with the sweeping accel and period when both are recorded; null for an import with no recorded mode. */
export function buildMode(mode: Mode | null, sweep: SweepSettings | null): ReportField | null {
  if (mode === null) return null;
  if (mode === "Pulse") return { label: "Mode", value: "Pulse" };
  let value = "Sweeping";
  if (sweep && sweep.sweeping_accel !== null && sweep.sweeping_period !== null) {
    value += `, ${sweep.sweeping_accel} mm/s², ${sweep.sweeping_period} s`;
  }
  return { label: "Mode", value };
}

/** The recorded sweep's "Sweep" and "Accel per Hz" settings fields, shared by the resonance and belts reports. */
export function sweepFields(s: SweepSettings | null): { sweep: ReportField | null; accelPerHz: ReportField | null } {
  const sweep = s ? { label: "Sweep", value: `${s.freq_start} to ${s.freq_end} Hz at ${s.hz_per_sec} Hz/s` } : null;
  const accelPerHz = s ? { label: "Accel per Hz", value: `${s.accel_per_hz} mm/s²` } : null;
  return { sweep, accelPerHz };
}

/** Drops trailing rows of `PAIRS_PER_ROW` cells that are entirely null, so a blank row costs no height. */
function trimTrailingEmptyRows(fields: (ReportField | null)[]): (ReportField | null)[] {
  let end = fields.length;
  while (end > 0) {
    const rowStart = Math.floor((end - 1) / PAIRS_PER_ROW) * PAIRS_PER_ROW;
    if (!fields.slice(rowStart, end).every((f) => f === null)) break;
    end = rowStart;
  }
  return fields.slice(0, end);
}

/**
 * The settings grid in its fixed positions: SCV, Max smoothing, Sweep, Accel per Hz, Mode,
 * Analysed up to, Saved. SCV, max smoothing and the analysis range come from the first axis' fit; the
 * sweep, accel per Hz and mode come from the session's recorded settings. A cell whose source is
 * missing (an import without sweep settings, or an axis with no analysis) stays null in place;
 * only a wholly empty trailing row is dropped.
 */
function buildSettings(
  meta: SessionMeta,
  axes: { axis: Axis; analysis: Analysis }[],
  saved: ReportInput["saved"],
): (ReportField | null)[] {
  const fit = axes[0] ? effectiveSettings(axes[0].analysis) : null;
  const s = meta.settings;

  const scv = fit ? { label: "SCV", value: `${fit.scv} mm/s` } : null;
  const maxSmoothing = fit
    ? { label: "Max smoothing", value: fit.max_smoothing !== null ? `${fit.max_smoothing} mm` : "auto" }
    : null;
  const { sweep, accelPerHz } = sweepFields(s);
  const mode = buildMode(meta.mode, s);
  const analysed = fit ? { label: "Analysed up to", value: `${fit.max_freq} Hz` } : null;
  const savedField = saved ? { label: "Saved", value: formatTime(saved.createdAt) } : null;

  return trimTrailingEmptyRows([scv, maxSmoothing, sweep, accelPerHz, mode, analysed, savedField]);
}

function selectionSourceText(selection: Selection, contributors: string[]): string {
  if (selection.choice === "combined")
    return contributors.length > 0 ? `Combined (${contributors.join(", ")})` : "Combined";
  if (selection.choice === "best_y") return selection.best_y ? `Best Y (${selection.best_y})` : "Best Y";
  return selection.choice.chip;
}

function buildPick(entry: { axis: Axis; analysis: Analysis }, selection: Selection): ReportPick {
  const { axis, analysis } = entry;
  const axisSelection = selection.axes.find((a) => a.axis === axis) ?? null;
  const source = selectionSourceText(selection, axisSelection?.contributors ?? []);
  const context = `${axis} · ${PROFILE_LABELS[selection.profile]} · ${source}`;

  if (!axisSelection || axisSelection.unavailable !== null || !axisSelection.pick) {
    const reason = axisSelection?.unavailable ?? "no_axis";
    return { axis, context, pick: null, details: UNAVAILABLE_TEXT[reason] };
  }

  const { pick } = axisSelection;
  const recommendation = selectedRecommendation(analysis, axisSelection);
  const found = recommendation?.all.find((c) => c.name === pick.name && c.freq === pick.freq);
  if (!found || !recommendation) return { axis, context, pick: null, details: UNAVAILABLE_TEXT.no_recommendation };

  const details =
    `vibrations ${(found.vibrs * 100).toFixed(1)}% · smoothing ${found.smoothing.toFixed(3)} mm · ` +
    `max accel ${formatAccel(found.max_accel)} · ζ ${recommendation.settings.damping_ratio.toFixed(3)}`;
  return { axis, context, pick: `${pick.name.toUpperCase()} at ${formatHz(pick.freq)} Hz`, details };
}

/** The rows of `recommendation`'s fitted shapers, then its unfitted ones, with `pick` marked. */
function buildRows(recommendation: Recommendation | null, pick: ShaperPick | null): ShaperRow[] {
  if (!recommendation) return [];
  const fitted = recommendation.all.map(
    (c): ShaperRow => ({
      name: c.name,
      freq: `${formatHz(c.freq)} Hz`,
      vibrations: `${(c.vibrs * 100).toFixed(1)}%`,
      smoothing: `${c.smoothing.toFixed(3)} mm`,
      maxAccel: formatAccel(c.max_accel),
      picked: pick !== null && c.name === pick.name && c.freq === pick.freq,
      unfitted: false,
    }),
  );
  const unfitted = recommendation.unfitted.map(
    (u): ShaperRow => ({
      name: u.name,
      freq: "-",
      vibrations: "-",
      smoothing: "-",
      maxAccel: "-",
      picked: false,
      unfitted: true,
    }),
  );
  return [...fitted, ...unfitted];
}

function headingOf(axis: Axis, settings: FitSettings | null): string {
  if (!settings) return `Axis ${axis} frequency profile`;
  const freqText = settings.resonance_freq !== null ? `${formatHz(settings.resonance_freq)} Hz` : "n/a";
  return `Axis ${axis} frequency profile (ω0 ${freqText}, ζ ${settings.damping_ratio.toFixed(3)})`;
}

/** The chip's spectrogram source: its first probe point and that point's peaks, or null when it has no datasets. */
function spectrogramOf(chip: ChipAnalysis | null): { chip: string; point: number; peaks: PsdPeaks | null } | null {
  const first = chip?.datasets[0];
  if (!chip || !first) return null;
  const point = first[0];
  const peaks = chip.peaks.find(([p]) => p === point)?.[1] ?? null;
  return { chip: chip.chip, point, peaks };
}

/** `buildAxis`'s axis, or null when the analysis has neither a chip nor a summed chart to show. */
function buildAxis(
  entry: { axis: Axis; analysis: Analysis },
  selection: Selection,
  maxFreq: number,
): ReportAxis | null {
  const { axis, analysis } = entry;
  const axisSelection = selection.axes.find((a) => a.axis === axis) ?? null;
  const combined =
    axisSelection !== null && axisSelection.chip === null && axisSelection.unavailable === null ? axisSelection : null;

  let chart: ReportChart | null;
  let recommendation: Recommendation | null;
  let spectrogram: { chip: string; point: number; peaks: PsdPeaks | null } | null;
  if (combined) {
    recommendation = analysis.worst_case;
    const contributor = analysis.per_chip.find((c) => c.chip === combined.contributors[0]) ?? null;
    spectrogram = spectrogramOf(contributor);
    const firstChip = analysis.per_chip[0] ?? null;
    if (analysis.summed !== null)
      chart = { kind: "summed", summed: analysis.summed, recommendation, peaks: spectrogram?.peaks ?? null };
    else if (firstChip !== null) chart = { kind: "chip", chip: firstChip, recommendation };
    else chart = null;
  } else {
    const chipName = axisSelection?.chip ?? analysis.per_chip[0]?.chip ?? null;
    const chipAnalysis = analysis.per_chip.find((c) => c.chip === chipName) ?? analysis.per_chip[0] ?? null;
    if (chipAnalysis === null) return null;
    recommendation = chipAnalysis.recommendation;
    chart = { kind: "chip", chip: chipAnalysis, recommendation };
    spectrogram = spectrogramOf(chipAnalysis);
  }
  if (chart === null) return null;

  const pick = axisSelection?.pick ?? null;
  const rows = buildRows(recommendation, pick);
  const note = rows.length === 0 ? UNAVAILABLE_TEXT[axisSelection?.unavailable ?? "no_recommendation"] : null;
  const pickedShaper = rows.some((r) => r.picked) ? (pick?.name ?? null) : null;
  const heading = headingOf(axis, recommendation?.settings ?? effectiveSettings(analysis));

  return { axis, heading, chart, pickedShaper, spectrogram, maxFreq, rows, note };
}

export function buildReport(input: ReportInput): ReportData {
  const { meta, axes, selection, saved, exportedAt } = input;
  const sortedAxes = [...axes].sort((a, b) => a.axis.localeCompare(b.axis));

  const title = saved ? (saved.label ?? saved.id) : (meta.name ?? meta.id);
  const subtitle = buildSubtitle("Resonance test", meta);
  const settings = buildSettings(meta, sortedAxes, saved);
  // A session served by a daemon built before `motors` existed has no such field.
  const motors = buildMotors(meta.motors ?? []);
  const picks = sortedAxes.map((a) => buildPick(a, selection));
  const sharedMaxFreq = Math.max(200, ...sortedAxes.map((a) => effectiveSettings(a.analysis)?.max_freq ?? 0));
  const reportAxes = sortedAxes
    .map((a) => buildAxis(a, selection, sharedMaxFreq))
    .filter((a): a is ReportAxis => a !== null);

  const footer = { left: `Wobblescope ${BUILD_VERSION}`, right: `Exported ${formatTime(exportedAt.toISOString())}` };

  return {
    title,
    stem: title,
    subtitle,
    settings,
    motors,
    picks,
    axes: reportAxes,
    footer,
    explored: saved?.explored ?? false,
  };
}
