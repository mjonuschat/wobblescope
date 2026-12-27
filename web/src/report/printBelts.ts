import type { EChartsCoreOption } from "echarts/core";

import { BADGE_PADDING } from "@/components/charts/common";
import { beltOverlayOption, beltScatterOption } from "@/components/charts/beltOptions";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { BeltsReportData } from "./beltsData";
import {
  PRINT_FONT,
  estimateTextWidth,
  legendRowHeight,
  plainLegends,
  plainText,
  printAxes,
  printBase,
  smallRich,
  staggerLifts,
} from "./printChart";
import type { LabelBox } from "./printChart";

export type BeltsChart = "profile" | "cross";

type Obj = Record<string, unknown>;

const SMALL = PRINT_FONT.small;
/** ECharts' default label distance of a markPoint label positioned "top" or "end". */
const LABEL_DISTANCE = 5;
/** How far each badge rises per step while staggering, like the other reports' peak labels. */
const LIFT_STEP = 2;
/** The gap the belt profile's tallest badge keeps below the legend row. */
const BADGE_GAP = 4;

/** One peak badge read from a series' own markPoint entry, before any lift is applied. */
interface Badge {
  seriesIndex: number;
  pointIndex: number;
  x: number;
  /** The raw data value the badge's marker sits at; `yOf` maps it to chart pixels. */
  value: number;
  width: number;
  height: number;
  symbolRadius: number;
}

/**
 * Every peak badge of `series`, in markPoint order, from the badges' own text, rich padding and
 * marker size: `xOf` turns a mark's x coordinate into chart pixels, and `yValueOf` extracts the
 * raw y value its position comes from.
 */
function badgePoints(series: Obj[], xOf: (coordX: number) => number, yValueOf: (coord: number[]) => number): Badge[] {
  const badges: Badge[] = [];
  series.forEach((shown, seriesIndex) => {
    const markPoint = shown.markPoint as { data?: Obj[]; symbolSize?: number } | undefined;
    if (!markPoint?.data) return;
    const symbolRadius = Number(markPoint.symbolSize ?? 6) / 2;
    markPoint.data.forEach((point, pointIndex) => {
      const coord = point.coord as number[] | undefined;
      if (!coord) return;
      const label = point.label as Obj;
      const text = plainText(String(label.formatter ?? ""));
      const rich = (label.rich as Obj | undefined)?.badge as Obj | undefined;
      const padding = (rich?.padding as number[] | undefined) ?? [1, BADGE_PADDING];
      const width = estimateTextWidth(text, SMALL) + 2 * padding[1];
      const height = SMALL + 2 * padding[0];
      badges.push({ seriesIndex, pointIndex, x: xOf(coord[0]), value: yValueOf(coord), width, height, symbolRadius });
    });
  });
  return badges;
}

/** A badge's box once it has risen `lift` pixels above its resting place at `y`. */
function badgeBox(badge: Badge, y: number, lift: number): LabelBox {
  const bottom = y - badge.symbolRadius - LABEL_DISTANCE - lift;
  return { x0: badge.x - badge.width / 2, x1: badge.x + badge.width / 2, y0: bottom - badge.height, y1: bottom };
}

/** Every badge lifted, highest value first, until no two of their boxes touch. */
function staggeredLifts(badges: Badge[], yOf: (value: number) => number): number[] {
  if (badges.length === 0) return [];
  const order = badges.map((_, index) => index).sort((a, b) => badges[b].value - badges[a].value);
  return staggerLifts(
    badges.length,
    (index, lift) => badgeBox(badges[index], yOf(badges[index].value), lift),
    order,
    LIFT_STEP,
  );
}

/**
 * Lifted badges written back onto their series' markPoint labels, in the report's 10 pt type. Lifts
 * were computed from the flattened badge list in `badgePoints`' order, so `cursor` walks the same
 * series and point order here to match each markPoint label back to its lift.
 */
function withLiftedBadges(series: Obj[], lifts: number[]): Obj[] {
  let cursor = 0;
  return series.map((shown) => {
    const markPoint = shown.markPoint as { data?: Obj[] } | undefined;
    if (!markPoint?.data) return shown;
    return {
      ...shown,
      markPoint: {
        ...markPoint,
        data: markPoint.data.map((point) => {
          const lift = lifts[cursor] ?? 0;
          cursor += 1;
          const label = point.label as Obj;
          return {
            ...point,
            label: {
              ...label,
              fontSize: SMALL,
              ...(lift > 0 ? { offset: [0, -lift] } : {}),
              rich: smallRich(label.rich as Obj),
            },
          };
        }),
      },
    };
  });
}

/**
 * The belt profile's plot margins, in chart pixels; the legend and the tallest badge fit above them.
 * Chosen for print, not read from `beltOverlayOption`, so check them against its `grid` if that changes.
 */
const PROFILE_GRID = { top: 44, left: 72, right: 24, bottom: 40 };

/**
 * The belt profile (`beltOverlayOption`) with both belts' badges in the report's type: paired
 * peaks keep their letters, unpaired ones their numbers. The y axis stretches just enough that
 * the highest badge, after staggering close peaks apart, clears the legend row; on a result with
 * no peaks at all it is left as the app computed it.
 */
function profileChart(data: BeltsReportData, theme: ChartTheme, size: { width: number; height: number }): Obj {
  const option = printBase(beltOverlayOption(data.result, theme, data.names));
  const plotWidth = size.width - PROFILE_GRID.left - PROFILE_GRID.right;
  const plotHeight = size.height - PROFILE_GRID.top - PROFILE_GRID.bottom;
  const maxFreq = data.result.max_freq > 0 ? data.result.max_freq : 1;
  const xOf = (freq: number) => PROFILE_GRID.left + (freq / maxFreq) * plotWidth;

  const series = option.series as Obj[];
  const badges = badgePoints(series, xOf, (coord) => coord[1]);
  const values = badges.map((badge) => badge.value);
  const yAxisOption = option.yAxis as Obj;
  const min = Number(yAxisOption.min ?? 0);
  // The app's own max is computed over the whole PSD curve (beltOverlayOption), not just the
  // badged peaks; flooring at it keeps a tall out-of-band bump from being clipped off the chart.
  const curveTop = Number(yAxisOption.max ?? 0);
  const badgeTop = values.length > 0 ? Math.max(...values) : 0;
  const top = Math.max(badgeTop, curveTop);
  const legendBottom = legendRowHeight(SMALL);

  const { bounds, lifts } = stretchYAxisForBadges(badges, min, top, plotHeight, legendBottom);

  const printedYAxis = printAxes(option.yAxis, SMALL) as Obj;
  const finalYAxis =
    bounds.max > bounds.min ? { ...printedYAxis, ...bounds, max: Math.max(bounds.max, curveTop) } : printedYAxis;

  return {
    ...option,
    legend: plainLegends(option, theme),
    grid: { ...PROFILE_GRID },
    xAxis: printAxes(option.xAxis, SMALL),
    yAxis: finalYAxis,
    series: withLiftedBadges(series, lifts),
  };
}

/**
 * Stretches the profile's y axis, by repeated fixed-point search, until the badge lifts it
 * implies (after staggering close peaks apart) clear the legend row below `legendBottom` by
 * `BADGE_GAP`; settles once the headroom stops growing the lifts. With no badges, or no room to
 * stretch into, the axis and y mapping are left at `min`..`top` and nothing is lifted.
 */
function stretchYAxisForBadges(
  badges: Badge[],
  min: number,
  top: number,
  plotHeight: number,
  legendBottom: number,
): { bounds: { min: number; max: number }; yOf: (value: number) => number; lifts: number[] } {
  let bounds = { min, max: top > min ? top : min + 1 };
  let yOf = (_value: number) => PROFILE_GRID.top + plotHeight;
  let lifts = badges.map(() => 0);
  if (badges.length > 0 && top > min && plotHeight > 0) {
    const badgeHeight = badges[0].height;
    const symbolRadius = badges[0].symbolRadius;
    let extra = 0;
    // Capped at 5 rounds, with `taken` clamped below 1, so a badge whose lift never settles
    // cannot loop forever or stretch the axis bounds toward infinity.
    for (let round = 0; round < 5; round += 1) {
      const need = badgeHeight + symbolRadius + LABEL_DISTANCE + extra - (PROFILE_GRID.top - legendBottom) + BADGE_GAP;
      const taken = Math.min(Math.max(need / plotHeight, 0), 0.9);
      bounds = { min, max: min + (top - min) / (1 - taken) };
      const { max } = bounds;
      yOf = (value: number) => PROFILE_GRID.top + (1 - (value - min) / (max - min)) * plotHeight;
      lifts = staggeredLifts(badges, yOf);
      const highest = Math.max(0, ...lifts);
      if (highest === extra) break;
      extra = highest;
    }
  }
  return { bounds, yOf, lifts };
}

/**
 * The cross-belts comparison's base plot margins before they are squared to the cell. Chosen for
 * print, not read from `beltScatterOption`, so check them against its `grid` if that changes.
 */
const CROSS_GRID_BASE = { top: 44, left: 56, right: 16, bottom: 40 };

/**
 * The cross-belts slot's height when it is only as tall as its square plot needs, at `width`: the
 * legend row and axis labels `CROSS_GRID_BASE` already reserves, plus a plot as wide as the slot
 * leaves room for once its margins are taken out. `beltsLayout.ts` uses this so the offsets table
 * can sit directly under the plot instead of duplicating `CROSS_GRID_BASE`'s numbers.
 */
export function crossSlotHeight(width: number): number {
  const plot = Math.max(0, width - CROSS_GRID_BASE.left - CROSS_GRID_BASE.right);
  return CROSS_GRID_BASE.top + CROSS_GRID_BASE.bottom + plot;
}

/**
 * `base`'s margins widened on whichever side leaves room, so the plot they frame is a square: the
 * scatter's axes share one scale, and a non-square plot would stretch it. Centred left to right,
 * but top-aligned, just below the legend `base.top` already clears, instead of centred top to
 * bottom: a tall cell would otherwise leave a gap between the legend and the plot below it.
 */
function squareGrid(
  base: { top: number; left: number; right: number; bottom: number },
  size: { width: number; height: number },
): { top: number; left: number; right: number; bottom: number } {
  const availableWidth = size.width - base.left - base.right;
  const availableHeight = size.height - base.top - base.bottom;
  const plot = Math.max(0, Math.min(availableWidth, availableHeight));
  const extraWidth = Math.max(0, availableWidth - plot);
  const extraHeight = Math.max(0, availableHeight - plot);
  return {
    top: base.top,
    bottom: base.bottom + extraHeight,
    left: base.left + extraWidth / 2,
    right: base.right + extraWidth / 2,
  };
}

/**
 * The cross-belts comparison (`beltScatterOption`) in the report's type, its grid squared to the
 * cell so belt A's and belt B's shared scale reads true, and its paired peak badges staggered
 * apart where two pairs land close together.
 */
function crossChart(data: BeltsReportData, theme: ChartTheme, size: { width: number; height: number }): Obj {
  const option = printBase(beltScatterOption(data.result, theme, data.names));
  const grid = squareGrid(CROSS_GRID_BASE, size);
  const plotWidth = size.width - grid.left - grid.right;
  const plotHeight = size.height - grid.top - grid.bottom;
  const xAxisOption = option.xAxis as Obj;
  const yAxisOption = option.yAxis as Obj;
  const xMin = Number(xAxisOption.min ?? 0);
  const xMax = Number(xAxisOption.max ?? xMin + 1);
  const yMin = Number(yAxisOption.min ?? 0);
  const yMax = Number(yAxisOption.max ?? yMin + 1);
  const xOf = (value: number) =>
    xMax > xMin ? grid.left + ((value - xMin) / (xMax - xMin)) * plotWidth : grid.left + plotWidth / 2;
  const yOf = (value: number) =>
    yMax > yMin ? grid.top + (1 - (value - yMin) / (yMax - yMin)) * plotHeight : grid.top + plotHeight / 2;

  const series = option.series as Obj[];
  const badges = badgePoints(series, xOf, (coord) => coord[1]);
  const lifts = staggeredLifts(badges, yOf);

  return {
    ...option,
    legend: plainLegends(option, theme),
    grid,
    xAxis: printAxes(option.xAxis, SMALL),
    yAxis: printAxes(option.yAxis, SMALL),
    series: withLiftedBadges(series, lifts),
  };
}

/**
 * The app's belt chart option for `chart`, styled for the report at `size` points (one chart
 * pixel per point): interactive parts removed, 10 pt type, light theme, plain legends and peak
 * badges placed so none overlap.
 */
export function printBeltsOption(
  chart: BeltsChart,
  data: BeltsReportData,
  theme: ChartTheme,
  size: { width: number; height: number },
): EChartsCoreOption {
  switch (chart) {
    case "profile":
      return profileChart(data, theme, size) as EChartsCoreOption;
    case "cross":
      return crossChart(data, theme, size) as EChartsCoreOption;
  }
}
