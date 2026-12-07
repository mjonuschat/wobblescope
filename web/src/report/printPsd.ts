import type { EChartsCoreOption } from "echarts/core";

import { interp } from "@/components/charts/common";
import { psdOption } from "@/components/charts/options";
import type { CalibrationData } from "@/lib/generated/CalibrationData";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import type { SummedPsd } from "@/lib/generated/SummedPsd";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { PRINT_FONT, printAxes, stripInteraction } from "./printChart";
import type { ReportChart } from "./reportData";

type Obj = Record<string, unknown>;

/** The plot's margins in the chart's pixels; the legend boxes sit inside them. */
const GRID = { top: 30, left: 64, right: 64, bottom: 46 };
/** How far inside the plot's corner a legend box sits. */
const LEGEND_INSET = 6;
/** A legend box's padding above and below its items, the height of one item and the gap between two. */
const LEGEND_PADDING = 4;
const LEGEND_ROW = 12;
const LEGEND_ITEM_GAP = 3;
/** The gap between two legend boxes stacked in the same corner. */
const LEGEND_STACK_GAP = 8;

/** Shake&Tune's scheme for the per-axis curves: X red, Y green, Z blue, behind the sum. */
const AXIS_COLORS = ["rgb(196, 40, 40)", "rgb(36, 132, 56)", "rgb(40, 88, 200)"];
const SHAPER_DASHES = [
  [6, 3],
  [12, 4],
  [2, 3],
  [10, 4, 2, 4],
  [16, 4, 2, 4, 2, 4],
];

const shaperColors = (theme: ChartTheme) => [
  "rgb(116, 71, 200)",
  "rgb(0, 131, 144)",
  "rgb(191, 42, 130)",
  "rgb(150, 98, 0)",
  theme.accent,
];

const relaxColor = (theme: ChartTheme) => theme.alpha(theme.success, 0.35);
const warningColor = (theme: ChartTheme) => theme.alpha(theme.warning, 0.4);

/** Where a peak label is anchored, in the chart's pixels, and the text it shows. */
export interface PeakLabel {
  x: number;
  y: number;
  text: string;
}

export interface LabelBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** A label starts this far right of and below its peak, so the marker itself stays clear. */
const LABEL_OFFSET = { x: 8, y: 8 };
const LABEL_HEIGHT = PRINT_FONT.small + 6;
const LIFT_STEP = 2;
/** The average width of a character of the label font, as a share of its size. */
const LABEL_CHARACTER = 0.58;

/** Where `label`'s box lies once it is lifted `lift` pixels; its width is estimated from its text. */
export function peakLabelBox(label: PeakLabel, lift: number): LabelBox {
  const width = (label.text.length + 1) * PRINT_FONT.small * LABEL_CHARACTER;
  const bottom = label.y + LABEL_OFFSET.y - lift;
  return { x0: label.x + LABEL_OFFSET.x, x1: label.x + LABEL_OFFSET.x + width, y0: bottom - LABEL_HEIGHT, y1: bottom };
}

const overlaps = (a: LabelBox, b: LabelBox) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * How far each label is lifted, in pixels. The highest peak is placed first and keeps its place;
 * every label after it rises only as far as it must to clear the ones already placed.
 */
export function liftPeakLabels(labels: PeakLabel[]): number[] {
  const lifts = labels.map(() => 0);
  const placed: LabelBox[] = [];
  const highestFirst = labels.map((_, index) => index).sort((a, b) => labels[a].y - labels[b].y);
  for (const index of highestFirst) {
    let lift = 0;
    while (placed.some((box) => overlaps(box, peakLabelBox(labels[index], lift)))) lift += LIFT_STEP;
    placed.push(peakLabelBox(labels[index], lift));
    lifts[index] = lift;
  }
  return lifts;
}

/** The tick step that splits `range` into about five intervals: 1, 2, 2.5 or 5 times a power of ten. */
function tickStep(range: number): number {
  if (!(range > 0)) return 1;
  const rough = range / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((step) => step >= rough) ?? 10 * magnitude;
}

/** The vibration axis: from zero to the first tick at or above `peak`, in steps of that tick. */
function vibrationScale(peak: number): { max: number; interval: number } {
  const interval = tickStep(peak);
  return { max: Math.max(Math.ceil(peak / interval) * interval, interval), interval };
}

/** The largest value `series` reaches up to `maxFreq`. */
function highestValue(series: Obj[], maxFreq: number): number {
  const values = series.flatMap((s) =>
    (s.data as number[][]).filter(([freq]) => freq <= maxFreq).map(([, value]) => value),
  );
  return Math.max(0, ...values);
}

/** The frequency at which `data` is strongest. */
function peakFrequency(data: number[][]): number {
  if (data.length === 0) return 0;
  return data.reduce((best, point) => (point[1] > best[1] ? point : best))[0];
}

/** A rich-text label's plain text, for estimating how wide it draws. */
const plainText = (formatter: string) => formatter.replace(/\{\w+\|/g, "").replace(/\}/g, "");

/** The peak labels of `total`, placed beside their peaks and lifted clear of one another. */
function placePeakLabels(total: Obj, maxFreq: number, axisTop: number, size: { width: number; height: number }): void {
  const markPoint = total.markPoint as { data: Obj[] } | undefined;
  if (!markPoint) return;
  const plotWidth = size.width - GRID.left - GRID.right;
  const plotHeight = size.height - GRID.top - GRID.bottom;
  const labels = markPoint.data.map((point): PeakLabel => {
    const [freq, value] = point.coord as number[];
    return {
      x: GRID.left + (freq / maxFreq) * plotWidth,
      y: GRID.top + plotHeight - (value / axisTop) * plotHeight,
      text: plainText(String((point.label as Obj).formatter ?? "")),
    };
  });
  const lifts = liftPeakLabels(labels);
  markPoint.data = markPoint.data.map((point, index) => {
    const label = point.label as Obj;
    const rich = label.rich as Obj;
    return {
      ...point,
      label: {
        ...label,
        fontSize: PRINT_FONT.small,
        offset: [LABEL_OFFSET.x, LABEL_OFFSET.y - lifts[index]],
        backgroundColor: "rgba(255,255,255,0.85)",
        padding: [1, 2],
        rich: Object.fromEntries(
          Object.entries(rich).map(([key, style]) => [key, { ...(style as Obj), fontSize: PRINT_FONT.small }]),
        ),
      },
    };
  });
}

/** How tall a legend box of `items` draws, in the chart's pixels. */
export function legendHeight(items: number): number {
  return 2 * LEGEND_PADDING + items * LEGEND_ROW + Math.max(0, items - 1) * LEGEND_ITEM_GAP;
}

/** A legend box in a corner of the plot: one item per line, each sample a line with no centre dot. */
function legendBox(theme: ChartTheme, data: unknown[], side: "left" | "right", top: number): Obj {
  return {
    type: "plain",
    orient: "vertical",
    z: 20,
    data,
    top,
    [side]: GRID[side] + LEGEND_INSET,
    backgroundColor: "rgb(255, 255, 255)",
    borderColor: theme.grid,
    borderWidth: 1,
    padding: [LEGEND_PADDING, 8],
    itemGap: LEGEND_ITEM_GAP,
    itemWidth: 28,
    itemHeight: 8,
    itemStyle: { color: "transparent", borderColor: "transparent" },
    textStyle: { color: theme.text, fontSize: PRINT_FONT.small },
  };
}

/**
 * `peaks` lifted onto `summed`, which is the chips added up and so runs higher than the one chip
 * the peaks were found in. Their frequencies and numbering are the chip's, so they still name what
 * the spectrogram below marks.
 */
function peaksOnSummed(peaks: PsdPeaks, summed: SummedPsd): PsdPeaks {
  return {
    ...peaks,
    peaks: peaks.peaks.map((peak) => ({ ...peak, level: interp(summed.freq_bins, summed.psd, peak.freq) })),
  };
}

/**
 * The summed PSD as a chip recorded at one probe point, carrying the peaks of the chip that
 * contributed to the pick. It draws through `psdOption` like any chip, so a Combined pick's
 * profile has the same shaper curves, applied curve and peak badges.
 */
function summedAsChip(chart: Extract<ReportChart, { kind: "summed" }>): ChipAnalysis {
  const data: CalibrationData = {
    name: "X+Y+Z",
    freq_bins: chart.summed.freq_bins,
    psd_x: chart.summed.psd_x,
    psd_y: chart.summed.psd_y,
    psd_z: chart.summed.psd_z,
    psd_sum: chart.summed.psd,
    normalized: true,
  };
  return {
    chip: "summed",
    health: "Ok",
    datasets: [[0, data]],
    windows: [],
    peaks: chart.peaks ? [[0, peaksOnSummed(chart.peaks, chart.summed)]] : [],
    recommendation: chart.recommendation,
  };
}

/**
 * `series` with only the first probe point's curves, named without their point, as the report draws
 * that point alone. `psdOption` prefixes every measured curve of a chip recorded at several points
 * with its point ("Point 2 Total"); a shaper's curve is never prefixed and stays.
 */
function firstPointOnly(series: Obj[], chip: ChipAnalysis): Obj[] {
  if (chip.datasets.length < 2) return series;
  const first = `Point ${chip.datasets[0][0] + 1} `;
  return series
    .filter((s) => !/^Point \d+ /.test(String(s.name)) || String(s.name).startsWith(first))
    .map((s) => (String(s.name).startsWith(first) ? { ...s, name: String(s.name).slice(first.length) } : s));
}

/**
 * The frequency profile of `chart` styled for print: the app's own option with the measured curves
 * in the Shake&Tune colours, each fitted shaper in its own colour and dash pattern (the picked one
 * thicker, with its applied curve), the peak labels spread so they do not overlap, and the legends
 * as boxes inside the plot, in the corner away from the main peak.
 */
export function printPsdOption(
  chart: ReportChart,
  pickedShaper: string | null,
  maxFreq: number,
  theme: ChartTheme,
  size: { width: number; height: number },
): EChartsCoreOption {
  const chip = chart.kind === "chip" ? chart.chip : summedAsChip(chart);
  const option = stripInteraction(
    psdOption({ chip, recommendation: chart.recommendation, maxFreq, maxScale: null, theme }),
  );
  const series = firstPointOnly(option.series as Obj[], chip).map((s) => ({ ...s }));
  const measured = series.filter((s) => s.yAxisIndex === undefined);
  const shapers = series.filter((s) => s.yAxisIndex === 1);
  const applied = series.filter((s) => s.yAxisIndex === 0 && s.name === `With ${pickedShaper} applied`);

  measured.forEach((s, index) => {
    const color = index === 0 ? theme.text : AXIS_COLORS[(index - 1) % AXIS_COLORS.length];
    if (index === 0) s.name = "X+Y+Z";
    s.symbol = "none";
    s.color = color;
    s.z = index === 0 ? 5 : 2;
    s.lineStyle = { color, width: index === 0 ? 2.2 : 1.2, type: "solid" };
  });

  const colors = shaperColors(theme);
  const colorOfShaper: Record<string, string> = {};
  shapers.forEach((s, index) => {
    const color = colors[index % colors.length];
    colorOfShaper[String(s.name)] = color;
    s.symbol = "none";
    s.color = color;
    s.lineStyle = {
      color,
      type: SHAPER_DASHES[index % SHAPER_DASHES.length],
      width: s.name === pickedShaper ? 2.5 : 1.5,
    };
  });

  for (const s of applied) {
    const color = colorOfShaper[String(pickedShaper)] ?? theme.text;
    s.name = `${pickedShaper} applied`;
    s.symbol = "none";
    s.color = color;
    s.lineStyle = { color, width: 2, type: "solid" };
  }

  const peak = highestValue([...measured, ...applied], maxFreq) * 1.05;
  const left = vibrationScale(peak);
  const total = measured[0];
  if (total && chart.kind === "summed") {
    // The thresholds and their bands are the contributing chip's, and do not hold for the chips added up.
    delete total.markLine;
    delete total.markArea;
  }
  const bands = total?.markArea !== undefined;
  if (total) {
    placePeakLabels(total, maxFreq, left.max, size);
    const markLine = total.markLine as { data: Obj[] } | undefined;
    if (markLine) {
      // The recommended-shaper marker is an `xAxis` line; the report names the pick in its strip instead.
      markLine.data = markLine.data
        .filter((line) => line.xAxis === undefined)
        .map((line) => ({ ...line, lineStyle: { color: theme.text, type: "dashed", width: 1 } }));
    }
  }

  const bandSeries = (name: string, color: string): Obj => ({
    name,
    type: "line",
    data: [],
    color,
    symbol: "none",
    lineStyle: { width: 0 },
    areaStyle: { color },
  });
  const bandEntry = (name: string, color: string) => ({
    name,
    icon: "rect",
    itemStyle: { color, borderColor: "transparent" },
  });
  const measuredNames = [
    ...measured.map((s) => s.name as string),
    ...(bands ? [bandEntry("Relax region", relaxColor(theme)), bandEntry("Warning region", warningColor(theme))] : []),
  ];
  const shaperNames = [...shapers, ...applied].map((s) => s.name as string);

  // Both boxes go in the corner away from the main peak, stacked, unless the plot is too short.
  const away = peakFrequency((total?.data as number[][] | undefined) ?? []) < maxFreq / 2 ? "right" : "left";
  const firstTop = GRID.top + LEGEND_INSET;
  const secondTop = firstTop + legendHeight(measuredNames.length) + LEGEND_STACK_GAP;
  const stacked = secondTop + legendHeight(shaperNames.length) <= size.height - GRID.bottom;
  const opposite = away === "right" ? "left" : "right";
  const legend = [
    legendBox(theme, measuredNames, away, firstTop),
    ...(shaperNames.length > 0
      ? [legendBox(theme, shaperNames, stacked ? away : opposite, stacked ? secondTop : firstTop)]
      : []),
  ];

  // The shapers' scale sits beside the vibration axis; without a shaper curve it would be empty.
  const printed = printAxes(option.yAxis);
  const yAxis = (Array.isArray(printed) ? printed : [printed])
    .map((axis: Obj, index: number) =>
      index === 0 ? { ...axis, max: left.max, interval: left.interval } : { ...axis, max: 1, interval: 0.2 },
    )
    .slice(0, shapers.length > 0 ? undefined : 1);

  return {
    ...option,
    grid: GRID,
    legend,
    xAxis: printAxes(option.xAxis),
    yAxis,
    series: [
      ...measured,
      ...shapers,
      ...applied,
      ...(bands
        ? [bandSeries("Relax region", relaxColor(theme)), bandSeries("Warning region", warningColor(theme))]
        : []),
    ],
  };
}
