import { baselineForAxes, effectiveSettings, toPercent } from "@/pages/session/fit";
import { pairSnippet } from "@/pages/session/pairSnippet";
import { outcomeText, sourceText } from "@/pages/session/MetaPanel";
import { UNAVAILABLE_TEXT } from "@/pages/session/RecommendationPanel";
import { PROFILE_LABELS } from "@/pages/session/SelectionControls";
import { selectedRecommendation } from "@/pages/session/selectedRecommendation";
import { chipLabel, formatAccel, formatHz, formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { Pick as ShaperPick } from "@/lib/generated/Pick";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { SummedPsd } from "@/lib/generated/SummedPsd";

export interface ReportField {
  label: string;
  value: string;
}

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
  | { kind: "summed"; summed: SummedPsd };

export interface ReportAxis {
  axis: Axis;
  /** "Axis X, adxl345" / "Axis X, all chips (a, b)" */
  title: string;
  chart: ReportChart;
  maxFreq: number;
  rows: ShaperRow[];
  /**
   * The page's text for why the axis has no shaper rows, which is its unavailable reason, or the
   * generic no-recommendation text when none is recorded. Set when `rows` is empty, else null.
   */
  note: string | null;
}

export interface ReportData {
  title: string;
  stem: string;
  header: ReportField[];
  changes: ReportField[];
  profile: string;
  source: string;
  picks: ReportField[];
  axes: ReportAxis[];
  config: string;
  footer: string;
}

export interface ReportInput {
  meta: SessionMeta;
  params: FitParams;
  overrides: string[];
  axes: { axis: Axis; analysis: Analysis }[];
  selection: Selection;
  saved: { id: string; label: string | null; createdAt: string; daemonVersion: string } | null;
  exportedAt: Date;
}

/** The FitParams keys `fitChanges` compares, in the order they are reported. */
const FIT_PARAM_KEYS = [
  "scv",
  "damping_ratio",
  "max_smoothing",
  "max_vibrations",
  "test_damping_ratios",
  "max_freq",
  "max_shaper_freq",
  "shapers",
  "sweep_rate",
] as const satisfies readonly (keyof FitParams)[];

const FIT_PARAM_LABELS: Record<(typeof FIT_PARAM_KEYS)[number], string> = {
  scv: "Square corner velocity",
  damping_ratio: "Damping ratio",
  max_smoothing: "Max smoothing",
  max_vibrations: "Max vibrations",
  test_damping_ratios: "Test damping ratios",
  max_freq: "Max frequency",
  max_shaper_freq: "Max shaper frequency",
  shapers: "Shapers",
  sweep_rate: "Sweep rate",
};

function formatFitValue(key: (typeof FIT_PARAM_KEYS)[number], value: FitParams[typeof key]): string {
  if (value === null) return "auto";
  switch (key) {
    case "scv":
      return `${value} mm/s`;
    case "damping_ratio":
      return String(value);
    case "max_smoothing":
      return `${value} mm`;
    case "max_vibrations":
      return `${toPercent(value as number)}%`;
    case "test_damping_ratios":
      return (value as number[]).join(" ");
    case "max_freq":
      return `${value} Hz`;
    case "max_shaper_freq":
      return `${value} Hz`;
    case "shapers":
      return (value as string[]).join(" ");
    case "sweep_rate":
      return `${value} Hz/s`;
  }
}

/** Every fit setting that differs from what the session's printer recorded, plus every override. */
export function fitChanges(meta: SessionMeta, axes: Axis[], params: FitParams, overrides: string[]): ReportField[] {
  const baseline = baselineForAxes(meta, axes).params;
  const fields: ReportField[] = [];
  for (const key of FIT_PARAM_KEYS) {
    const before = baseline[key];
    const after = params[key];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    fields.push({
      label: FIT_PARAM_LABELS[key],
      value: `${formatFitValue(key, before)} -> ${formatFitValue(key, after)}`,
    });
  }
  for (const override of overrides) fields.push({ label: "Override", value: override });
  return fields;
}

function fileNameOf(meta: SessionMeta): string | null {
  return meta.source === "Capture" ? null : meta.source.CsvImport.original_file_name;
}

function buildHeader(
  meta: SessionMeta,
  axes: { axis: Axis; analysis: Analysis }[],
  saved: ReportInput["saved"],
): ReportField[] {
  const fields: ReportField[] = [];
  const push = (label: string, value: string) => fields.push({ label, value });

  push("Source", sourceText(meta));
  const file = fileNameOf(meta);
  if (file !== null) push("File name", file);
  push("Created", formatTime(meta.created_at));
  push("Outcome", outcomeText(meta.outcome));
  push("Printer", meta.printer?.name ?? "Not recorded");
  if (meta.printer?.klipper_version) push("Klipper", meta.printer.klipper_version);
  if (meta.printer?.square_corner_velocity != null) {
    push("Square corner velocity", `${meta.printer.square_corner_velocity} mm/s`);
  }
  if (meta.printer?.damping_ratio_x != null) push("Damping ratio X", String(meta.printer.damping_ratio_x));
  if (meta.printer?.damping_ratio_y != null) push("Damping ratio Y", String(meta.printer.damping_ratio_y));

  const s = meta.settings;
  if (s) {
    push("Frequency range", `${s.freq_start} to ${s.freq_end} Hz`);
    push("Ramp", `${s.hz_per_sec} Hz/s`);
    push("Accel per Hz", `${s.accel_per_hz} mm/s²`);
    if (s.sweeping_accel !== null) push("Sweeping accel", `${s.sweeping_accel} mm/s²`);
    if (s.sweeping_period !== null) push("Sweeping period", `${s.sweeping_period} s`);
  }

  const first = axes[0];
  if (first) {
    const fit = effectiveSettings(first.analysis);
    if (fit) push("Analysed up to", `${fit.max_freq} Hz`);
    push("Analysis version", first.analysis.core_version);
  }

  push("Session", meta.name ?? meta.id);
  if (saved) {
    push("Result", saved.id);
    push("Saved", formatTime(saved.createdAt));
    push("Saved with", saved.daemonVersion);
  }
  return fields;
}

function selectionSourceText(selection: Selection): string {
  if (selection.choice === "combined") return "Combined";
  if (selection.choice === "best_y") return selection.best_y ? `Best Y (${selection.best_y})` : "Best Y";
  return selection.choice.chip;
}

/** What a pick's value names as where it came from: the chip, or Combined's contributors. */
function pickSourceText(axisSelection: AxisSelection): string {
  if (axisSelection.chip !== null) return axisSelection.chip;
  return `all chips (${axisSelection.contributors.join(", ")})`;
}

function buildPick(entry: { axis: Axis; analysis: Analysis }, selection: Selection): ReportField {
  const { axis, analysis } = entry;
  const axisSelection = selection.axes.find((a) => a.axis === axis) ?? null;
  if (!axisSelection || axisSelection.unavailable !== null || !axisSelection.pick) {
    const reason = axisSelection?.unavailable ?? "no_axis";
    return { label: axis, value: UNAVAILABLE_TEXT[reason] };
  }
  const { pick } = axisSelection;
  const recommendation = selectedRecommendation(analysis, axisSelection);
  const found = recommendation?.all.find((c) => c.name === pick.name && c.freq === pick.freq);
  if (!found) return { label: axis, value: UNAVAILABLE_TEXT.no_recommendation };
  return { label: axis, value: `${pick.name} at ${formatHz(pick.freq)} Hz, from ${pickSourceText(axisSelection)}` };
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
  let title: string;
  if (combined) {
    recommendation = analysis.worst_case;
    const firstChip = analysis.per_chip[0] ?? null;
    if (analysis.summed !== null) chart = { kind: "summed", summed: analysis.summed };
    else if (firstChip !== null) chart = { kind: "chip", chip: firstChip, recommendation };
    else chart = null;
    title = `Axis ${axis}, all chips (${combined.contributors.join(", ")})`;
  } else {
    const chipName = axisSelection?.chip ?? analysis.per_chip[0]?.chip ?? null;
    const chipAnalysis = analysis.per_chip.find((c) => c.chip === chipName) ?? analysis.per_chip[0] ?? null;
    if (chipAnalysis === null) return null;
    recommendation = chipAnalysis.recommendation;
    chart = { kind: "chip", chip: chipAnalysis, recommendation };
    title = `Axis ${axis}, ${chipLabel(chipAnalysis.chip)}`;
  }
  if (chart === null) return null;

  const rows = buildRows(recommendation, axisSelection?.pick ?? null);
  const note = rows.length === 0 ? UNAVAILABLE_TEXT[axisSelection?.unavailable ?? "no_recommendation"] : null;
  return { axis, title, chart, maxFreq, rows, note };
}

export function buildReport(input: ReportInput): ReportData {
  const { meta, params, overrides, axes, selection, saved, exportedAt } = input;
  const sortedAxes = [...axes].sort((a, b) => a.axis.localeCompare(b.axis));

  const title = saved ? (saved.label ?? saved.id) : (meta.name ?? meta.id);
  const header = buildHeader(meta, sortedAxes, saved);
  const changes = fitChanges(
    meta,
    sortedAxes.map((a) => a.axis),
    params,
    overrides,
  );
  const profile = PROFILE_LABELS[selection.profile];
  const source = selectionSourceText(selection);
  const picks = sortedAxes.map((a) => buildPick(a, selection));
  const sharedMaxFreq = Math.max(200, ...sortedAxes.map((a) => effectiveSettings(a.analysis)?.max_freq ?? 0));
  const reportAxes = sortedAxes
    .map((a) => buildAxis(a, selection, sharedMaxFreq))
    .filter((a): a is ReportAxis => a !== null);

  const snippetOf = (axis: Axis) => selection.axes.find((a) => a.axis === axis)?.snippet ?? null;
  const x = snippetOf("X");
  const y = snippetOf("Y");
  const config = pairSnippet(x, y) ?? x ?? y ?? "";

  const footer = `Wobblescope ${BUILD_VERSION}, exported ${formatTime(exportedAt.toISOString())}`;

  return { title, stem: title, header, changes, profile, source, picks, axes: reportAxes, config, footer };
}
