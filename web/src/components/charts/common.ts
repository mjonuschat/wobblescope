import type { EChartsCoreOption } from "echarts/core";

import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";
import { formatFrequency, siEnergy } from "./format";

/** Pairs each value with its bin. `xs` may be longer than `ys`: a shaper whose range ends lower has fewer values. */
export const zip = (xs: number[], ys: number[]) => ys.map((y, i) => [xs[i], y]);

/** The value of `ys` (sampled at `xs`) at `at`, linearly between samples and held at the ends. */
export function interp(xs: number[], ys: number[], at: number): number {
  const n = Math.min(xs.length, ys.length);
  if (n === 0) return 0;
  if (at <= xs[0]) return ys[0];
  for (let i = 1; i < n; i++) {
    if (at <= xs[i]) {
      const t = (at - xs[i - 1]) / (xs[i] - xs[i - 1]);
      return ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
  }
  return ys[n - 1];
}

export const splitLine = (theme: ChartTheme) => ({ lineStyle: { color: theme.grid } });
export const palette = (theme: ChartTheme) => [theme.accent, ...theme.series];

/**
 * Box-select and wheel zoom, driven from the page's own buttons (see ChartZoomControls). The
 * toolbox is what registers the box-select brush, and `show: false` would skip it, so it stays
 * shown but is moved off the canvas where it can be neither seen nor clicked. The x axis alone
 * zooms unless `both`.
 */
export function zoomControls(both: boolean, theme: ChartTheme): EChartsCoreOption {
  return {
    toolbox: {
      top: -100,
      feature: {
        dataZoom: {
          ...(both ? {} : { yAxisIndex: "none" }),
          // A flat accent box instead of the default gradient.
          brushStyle: { color: theme.alpha(theme.accent, 0.15), borderColor: theme.accent, borderWidth: 1 },
        },
      },
    },
    dataZoom: [{ type: "inside", xAxisIndex: 0, ...(both ? { yAxisIndex: 0 } : {}) }],
  };
}

/** One series of an axis tooltip, as ECharts passes it. */
export interface AxisTooltipItem {
  seriesName?: string;
  marker?: string;
  value?: unknown;
}

export function axisTooltip(xUnit = "Hz", format: (value: number, item: AxisTooltipItem) => string = siEnergy) {
  return {
    trigger: "axis" as const,
    formatter: (params: AxisTooltipItem | AxisTooltipItem[]): string => {
      const items = Array.isArray(params) ? params : [params];
      const x = Number((items[0]?.value as number[] | undefined)?.[0]);
      const lines = items.map(
        (item) => `${item.marker ?? ""}${item.seriesName ?? ""}: ${format(Number((item.value as number[])[1]), item)}`,
      );
      return [`${formatFrequency(x)} ${xUnit}`, ...lines].join("<br/>");
    },
  };
}

export function base(title: string | null, maxFreq: number, theme: ChartTheme): EChartsCoreOption {
  return {
    backgroundColor: "transparent",
    textStyle: { color: theme.text },
    color: palette(theme),
    title: title
      ? { text: title, left: 0, textStyle: { color: theme.text, fontSize: 13, fontWeight: 500 } }
      : undefined,
    tooltip: axisTooltip(),
    grid: { top: title ? 92 : 64, left: 64, right: 64, bottom: 40 },
    xAxis: { type: "value", name: "Hz", min: 0, max: maxFreq, splitLine: splitLine(theme) },
  };
}

/** The number badge of a peak label is this wide, so one and two digits sit alike, and it is centred on the peak. */
export const BADGE_WIDTH = 18;
export const BADGE_PADDING = 5;
export const BADGE_HALF = (BADGE_WIDTH + 2 * BADGE_PADDING) / 2;

/** How far apart, as a fraction of the frequency axis, two peak labels must be to sit on one level. */
export const LABEL_GAP = 0.09;
/** How far each level lifts a peak label, in pixels. */
export const LABEL_LIFT = 16;

/**
 * The level of each peak label, lowest first. A peak whose label would touch an earlier one (within
 * `gap` Hz) takes the lowest level those neighbours leave free, so labels in a crowd alternate.
 */
export function labelLevels(freqs: number[], gap: number): number[] {
  const levels: number[] = [];
  for (const freq of freqs) {
    const taken = new Set(levels.filter((_, j) => freq - freqs[j] < gap));
    let level = 0;
    while (taken.has(level)) level += 1;
    levels.push(level);
  }
  return levels;
}

/**
 * The widest a legend row may grow, on a chart with buttons in its top right corner (zoom, scale or
 * expand). A scrolling legend ends in its paging arrows, which
 * would otherwise sit under those buttons. ECharts ignores `right` on a legend and takes `width`
 * as its maximum, so this is a share of the chart: the 560 px a chart keeps at least leaves
 * about 190 px beside the 92 px the row starts at.
 */
export const LEGEND_WIDTH_FOR_BUTTONS = "66%";
