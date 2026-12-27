import { pairLetter } from "@/components/charts/beltOptions";
import { formatTime } from "@/lib/format";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import type { BeltsResult } from "@/lib/generated/BeltsResult";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import { BUILD_VERSION } from "@/lib/version";
import { type BeltNames, beltNames } from "@/pages/session/belts/beltNames";
import { imbalanceText } from "@/pages/session/belts/beltText";
import { healthGrade } from "@/pages/session/belts/healthGrade";

import { buildMode, buildMotors, buildSubtitle, sweepFields, type MotorTable, type ReportField } from "./reportData";

export interface BeltOffsetColumn {
  letter: string;
  /** "0.0 Hz" */
  frequencyDelta: string;
  /** "5.0 %" */
  amplitudeDelta: string;
}

export interface BeltsReportData {
  title: string;
  stem: string;
  /** "Belts comparison · 2026-12-07 10:15:00 · buster · Klipper v0.13.0-827" */
  subtitle: string;
  /** Positional, 3 per row: Sweep, Accel per Hz, Mode, Chip, Analysed up to, null. */
  settings: (ReportField | null)[];
  motors: MotorTable | null;
  /** "96.2%", or a dash when the score cannot be computed. */
  similarity: string;
  /** The page's belt level sentence. */
  beltLevel: string;
  /** The page's grade, marked experimental. */
  health: string;
  /** Empty: the band says "No peaks were paired across the belts." */
  offsets: BeltOffsetColumn[];
  result: BeltsResult;
  /** What the belts are called. */
  names: BeltNames;
  /** The analysed chip. */
  chip: string;
  footer: { left: string; right: string };
}

export interface BeltsReportInput {
  meta: SessionMeta;
  analysis: BeltsAnalysis;
  exportedAt: Date;
}

/**
 * The settings grid in its fixed positions: Sweep, Accel per Hz, Mode, Chip, Analysed up to,
 * null. Without recorded sweep settings the first three stay null in place; Chip and Analysed up
 * to come from the analysis itself.
 */
function buildSettings(meta: SessionMeta, analysis: BeltsAnalysis, result: BeltsResult): (ReportField | null)[] {
  const sweepSettings = meta.settings;
  const { sweep, accelPerHz } = sweepFields(sweepSettings);
  const mode = sweepSettings === null ? null : buildMode(meta.mode, sweepSettings);
  return [
    sweep,
    accelPerHz,
    mode,
    { label: "Chip", value: analysis.chip },
    { label: "Analysed up to", value: `${result.max_freq} Hz` },
    null,
  ];
}

/** One row per paired peak, lettered as the overlay marks them. */
function buildOffsets(result: BeltsResult): BeltOffsetColumn[] {
  return result.offsets.map((offset, order) => ({
    letter: pairLetter(order),
    frequencyDelta: `${offset.freq_delta.toFixed(1)} Hz`,
    amplitudeDelta: `${offset.amplitude_delta_percent.toFixed(1)} %`,
  }));
}

export function buildBeltsReport(input: BeltsReportInput): BeltsReportData {
  const { meta, analysis, exportedAt } = input;
  const result = analysis.result;
  if (result === null) throw new Error("Cannot build the belts report: the analysis has no comparison result.");

  const title = meta.name ?? meta.id;
  const similarity = result.similarity;
  const names = beltNames(meta);

  return {
    title,
    stem: title,
    subtitle: buildSubtitle("Belts comparison", meta),
    settings: buildSettings(meta, analysis, result),
    // A session served by a daemon built before `motors` existed has no such field.
    motors: buildMotors(meta.motors ?? [], names.a === "X" ? ["x", "z"] : ["x", "y"]),
    similarity: Number.isFinite(similarity) ? `${similarity.toFixed(1)}%` : "–",
    beltLevel: imbalanceText(result.imbalance, names),
    health: `${healthGrade(result.health)} (experimental)`,
    offsets: buildOffsets(result),
    result,
    names,
    chip: analysis.chip,
    footer: { left: `Wobblescope ${BUILD_VERSION}`, right: `Exported ${formatTime(exportedAt.toISOString())}` },
  };
}
