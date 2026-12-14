import type { EChartsCoreOption } from "echarts/core";

import { interp } from "@/components/charts/common";
import { psdOption } from "@/components/charts/options";
import type { CalibrationData } from "@/lib/generated/CalibrationData";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import type { SummedPsd } from "@/lib/generated/SummedPsd";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import {
  LABEL_CHARACTER,
  PRINT_FONT,
  estimateTextWidth,
  plainText,
  printAxes,
  staggerLifts,
  stripInteraction,
  type LabelBox,
} from "./printChart";
import type { ReportChart } from "./reportData";

type Obj = Record<string, unknown>;

/** The plot's left, right and bottom margins in the chart's pixels; its top margin is sized to fit the legend rows above it. */
const BASE_GRID = { left: 64, right: 64, bottom: 46 };
/** How far inside the plot's left edge a legend row starts. */
const LEGEND_INSET = 6;
/** A legend row's padding above and below its items and the height of one item. */
const LEGEND_PADDING = 4;
const LEGEND_ROW = 12;
/** A legend row's horizontal padding inside its border. */
const LEGEND_PADDING_X = 8;
/** The width of one legend item's colour swatch. */
const LEGEND_ITEM_SWATCH = 28;
/** The gap between two items on the same legend row. */
const LEGEND_ITEM_GAP = 10;
/** The gap between the measured and shaper legend rows, when both are shown. */
const LEGEND_ROW_GAP = 4;
/**
 * How far below the lowest legend row the plot starts: room for the y axis name echarts draws
 * just above the grid (its default `nameLocation: "end"`), plus a clearing for a peak label
 * lifted near the top.
 */
const LEGEND_PLOT_GAP = 36;
/** How far below the chart's top edge the first legend row starts. */
const TOP_INSET = 4;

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

/** A label starts this far right of and below its peak, so the marker itself stays clear. */
export const LABEL_OFFSET = { x: 8, y: 8 };
const LABEL_HEIGHT = PRINT_FONT.small + 6;
const LIFT_STEP = 2;

/** Where `label`'s box lies once it is lifted `lift` pixels; its width is estimated from its text. */
export function peakLabelBox(label: PeakLabel, lift: number): LabelBox {
  const width = (label.text.length + 1) * PRINT_FONT.small * LABEL_CHARACTER;
  const bottom = label.y + LABEL_OFFSET.y - lift;
  return { x0: label.x + LABEL_OFFSET.x, x1: label.x + LABEL_OFFSET.x + width, y0: bottom - LABEL_HEIGHT, y1: bottom };
}

/**
 * How far each label is lifted, in pixels. The highest peak is placed first and keeps its place;
 * every label after it rises only as far as it must to clear the ones already placed.
 */
export function liftPeakLabels(labels: PeakLabel[]): number[] {
  const highestFirst = labels.map((_, index) => index).sort((a, b) => labels[a].y - labels[b].y);
  return staggerLifts(labels.length, (index, lift) => peakLabelBox(labels[index], lift), highestFirst, LIFT_STEP);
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

/** The peak labels of `total`, placed beside their peaks and lifted clear of one another. */
function placePeakLabels(
  total: Obj,
  maxFreq: number,
  axisTop: number,
  size: { width: number; height: number },
  grid: { top: number; left: number; right: number; bottom: number },
): void {
  const markPoint = total.markPoint as { data: Obj[] } | undefined;
  if (!markPoint) return;
  const plotWidth = size.width - grid.left - grid.right;
  const plotHeight = size.height - grid.top - grid.bottom;
  const labels = markPoint.data.map((point): PeakLabel => {
    const [freq, value] = point.coord as number[];
    return {
      x: grid.left + (freq / maxFreq) * plotWidth,
      y: grid.top + plotHeight - (value / axisTop) * plotHeight,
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

/** How tall one legend row draws, in the chart's pixels; its items run left to right, so the row's height does not grow with their count. */
export function legendHeight(): number {
  return 2 * LEGEND_PADDING + LEGEND_ROW;
}

/**
 * The pixel box a legend row of `names` draws at `top`, estimated from the swatch and item gap
 * every item draws plus its text's estimated width. Used to check that no peak label ever reaches
 * into the row, alongside the box the row actually renders.
 */
export function legendBoxExtent(names: string[], top: number): LabelBox {
  const itemsWidth = names.reduce(
    (sum, name) => sum + LEGEND_ITEM_SWATCH + estimateTextWidth(name, PRINT_FONT.small) + LEGEND_ITEM_GAP,
    -LEGEND_ITEM_GAP,
  );
  const left = BASE_GRID.left + LEGEND_INSET;
  return { x0: left, x1: left + 2 * LEGEND_PADDING_X + itemsWidth, y0: top, y1: top + legendHeight() };
}

/** A legend row above the plot: items run left to right, each sample a line with no centre dot. */
function legendBox(theme: ChartTheme, data: unknown[], top: number): Obj {
  return {
    type: "plain",
    orient: "horizontal",
    z: 20,
    data,
    top,
    left: BASE_GRID.left + LEGEND_INSET,
    backgroundColor: "rgb(255, 255, 255)",
    borderColor: theme.grid,
    borderWidth: 1,
    padding: [LEGEND_PADDING, LEGEND_PADDING_X],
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
 * as boxes above the plot (two rows when there is a shaper legend), clear of the curves and peak labels.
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

  // Both rows sit above the plot, clear of every curve and peak label: the measured legend first,
  // the shaper legend below it when there is one. The plot starts far enough below the lowest row
  // that even a peak label lifted to clear its neighbours never reaches it.
  const row = legendHeight();
  const rows = shaperNames.length > 0 ? 2 : 1;
  const gridTop = TOP_INSET + rows * row + (rows > 1 ? LEGEND_ROW_GAP : 0) + LEGEND_PLOT_GAP;
  const grid = { ...BASE_GRID, top: gridTop };
  const legend = [
    legendBox(theme, measuredNames, TOP_INSET),
    ...(shaperNames.length > 0 ? [legendBox(theme, shaperNames, TOP_INSET + row + LEGEND_ROW_GAP)] : []),
  ];

  if (total) {
    placePeakLabels(total, maxFreq, left.max, size, grid);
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

  // The shapers' scale sits beside the vibration axis; without a shaper curve it would be empty.
  const printed = printAxes(option.yAxis);
  const yAxis = (Array.isArray(printed) ? printed : [printed])
    .map((axis: Obj, index: number) =>
      index === 0 ? { ...axis, max: left.max, interval: left.interval } : { ...axis, max: 1, interval: 0.2 },
    )
    .slice(0, shapers.length > 0 ? undefined : 1);

  return {
    ...option,
    grid,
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
