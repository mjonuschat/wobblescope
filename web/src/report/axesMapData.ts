import { formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import type { AxesMapChip } from "@/lib/generated/AxesMapChip";
import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";
import type { ChipMeta } from "@/lib/generated/ChipMeta";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { Tone } from "@/components/StatusDots";
import { mountingLabel } from "@/lib/mounting";
import {
  CONFIG_WORDS,
  DEFAULT_MAP,
  QUALITY_WORDS,
  STATE_WORDS,
  chipAxisText,
  degrees,
  formatMap,
  positionText,
} from "@/pages/session/axesMapFormat";

import { buildSubtitle, type ReportField } from "./reportData";

const MACHINE_AXES = ["X", "Y", "Z"] as const;
/** Shown for the chip axis when none was found, and for confidence or tilt when the axis was not measured. */
const NO_VALUE = "–";

export interface AxesMapAxisRow {
  axis: "X" | "Y" | "Z";
  /** "-z" */
  chipAxis: string;
  state: string;
  /** "100%", a dash when not measured. */
  confidence: string;
  /** "1.7°", a dash when not measured. */
  tilt: string;
}

export interface AxesMapReportData {
  title: string;
  stem: string;
  /** "Axes map calibration · 2026-12-11 09:00:00 · buster · Klipper v0.13.0-827" */
  subtitle: string;
  /** Positional, 3 per row: Speed, Acceleration, Probe point, Chip, Mounted on, Type. */
  settings: (ReportField | null)[];
  /** `formatMap(result.map)`, or "not determined" without a detected map. */
  detected: string;
  configured: { map: string; note: string | null };
  quality: { word: string; tone: Tone };
  /** One row per machine axis, X, Y and Z. */
  rows: AxesMapAxisRow[];
  result: AxesMapResult;
  footer: { left: string; right: string };
}

export interface AxesMapReportInput {
  meta: SessionMeta;
  chip: ChipMeta | null;
  outcome: Extract<AxesMapChip, { state: "Analysed" }>;
  exportedAt: Date;
}

/** Speed, Acceleration, Probe point, Chip, Mounted on, Type, in their fixed positions. */
function buildSettings(
  meta: SessionMeta,
  chip: ChipMeta | null,
  outcome: AxesMapReportInput["outcome"],
): (ReportField | null)[] {
  const run = meta.axes_map_run;
  const speed = run ? { label: "Speed", value: `${run.speed} mm/s` } : null;
  const accel = run ? { label: "Acceleration", value: `${run.accel} mm/s²` } : null;
  const point = meta.probe_points[0] ?? null;
  const probePoint = point ? { label: "Probe point", value: positionText(point.position) } : null;
  const chipField = { label: "Chip", value: outcome.chip };
  const mountedOn = { label: "Mounted on", value: mountingLabel(chip?.mounting ?? "toolhead") };
  const type = chip?.chip_type ? { label: "Type", value: chip.chip_type } : null;
  return [speed, accel, probePoint, chipField, mountedOn, type];
}

function buildRow(axis: (typeof MACHINE_AXES)[number], match: AxisMatch): AxesMapAxisRow {
  const measured = match.state === "measured";
  return {
    axis,
    chipAxis: match.chip_axis === null ? NO_VALUE : chipAxisText(match),
    state: STATE_WORDS[match.state],
    confidence: measured ? `${Math.round(match.confidence * 100)}%` : NO_VALUE,
    tilt: measured ? degrees(match.tilt_deg) : NO_VALUE,
  };
}

function buildConfigured(result: AxesMapResult): { map: string; note: string | null } {
  const map = result.configured_map === null ? DEFAULT_MAP : formatMap(result.configured_map);
  const note = result.config_check === null ? null : CONFIG_WORDS[result.config_check];
  return { map, note };
}

export function buildAxesMapReport(input: AxesMapReportInput): AxesMapReportData {
  const { meta, chip, outcome, exportedAt } = input;
  const { result } = outcome;

  const title = meta.name ?? meta.id;

  return {
    title,
    stem: title,
    subtitle: buildSubtitle("Axes map calibration", meta),
    settings: buildSettings(meta, chip, outcome),
    detected: result.map === null ? "not determined" : formatMap(result.map),
    configured: buildConfigured(result),
    quality: QUALITY_WORDS[result.quality.status],
    rows: result.axes.map((match, i) => buildRow(MACHINE_AXES[i], match)),
    result,
    footer: { left: `Wobblescope ${BUILD_VERSION}`, right: `Exported ${formatTime(exportedAt.toISOString())}` },
  };
}
