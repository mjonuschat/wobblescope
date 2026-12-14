import type { EChartsCoreOption } from "echarts/core";

import { BADGE_HALF, LABEL_LIFT } from "@/components/charts/common";
import { spectrogramOption } from "@/components/charts/spectrogramOptions";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import type { Spectrogram } from "@/lib/generated/Spectrogram";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { PRINT_FONT, printAxes, stripInteraction } from "./printChart";

type Obj = Record<string, unknown>;

/** The plot's margins in the chart's pixels; the right margin leaves room for the colour bar and its title. */
const GRID = { top: 30, right: 120, bottom: 36 };
/** A badge's pixel box rises this far above its level's line, so two badges on the same level do not touch. */
const BADGE_HEIGHT = PRINT_FONT.small + 6;
export const COLOR_BAR_TITLE = "Energy (log scale)";

export interface BadgeBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** Where a badge's pixel box lies at `level` (0, 1, 2…), centred on `x` and stacked upward by level. */
export function badgeBox(x: number, level: number): BadgeBox {
  const y1 = -level * LABEL_LIFT;
  return { x0: x - BADGE_HALF, x1: x + BADGE_HALF, y0: y1 - BADGE_HEIGHT, y1 };
}

const overlaps = (a: BadgeBox, b: BadgeBox) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * The level (0, 1, 2…) each badge at `xs` is lifted by, so that no two badges whose pixel boxes
 * would touch share a level. Badges are placed left to right, each taking the lowest level the
 * ones already placed leave free, as `liftPeakLabels` in `printPsd.ts` places its labels.
 */
export function stackBadges(xs: number[]): number[] {
  const levels = xs.map(() => 0);
  const placed: BadgeBox[] = [];
  const order = xs.map((_, index) => index).sort((a, b) => xs[a] - xs[b]);
  for (const index of order) {
    let level = 0;
    while (placed.some((box) => overlaps(box, badgeBox(xs[index], level)))) level += 1;
    placed.push(badgeBox(xs[index], level));
    levels[index] = level;
  }
  return levels;
}

/**
 * The colour bar's fixed-size parts, in pixels. `highOffset` and `lowOffset` describe ECharts'
 * own `visualMap-continuous`: with `calculable: false` and a `text` pair, the maximum label
 * always renders `highOffset` pixels below whatever `top` the bar is given, regardless of its
 * height or `textGap`, and the minimum label renders `itemHeight + 2 * textGap + lowOffset`
 * pixels below that same `top` (measured against echarts 6.1, since the component does not
 * expose its own layout). `labelHalf` and `titleHalf` are half a label's or the title's own
 * visual height, for clearance checks.
 */
const BAR = {
  titleTop: 4,
  gapTitleToBar: 12,
  textGap: 6,
  highOffset: 20,
  lowOffset: 30,
  labelHalf: 6,
  titleHalf: 5,
  bottomMargin: 6,
  minItemHeight: 40,
};

/** Where the colour bar's title and its two end labels sit, as the vertical span each visually occupies. */
export interface ColorBarLayout {
  titleTop: number;
  titleBottom: number;
  maxLabelTop: number;
  maxLabelBottom: number;
  barTop: number;
  minLabelTop: number;
  minLabelBottom: number;
  itemHeight: number;
}

/**
 * Stacks the colour bar's title, its bar (given to `visualMap` as `top` and `itemHeight`) and its
 * two end labels from the top of a slot `slotHeight` pixels tall, so the legend always lands
 * inside the slot: the title keeps a fixed position near the top, and the bar is whatever height
 * that leaves for its minimum label to still clear the bottom, down to a minimum so it never
 * collapses to nothing in a very short slot.
 */
export function colorBarLayout(slotHeight: number): ColorBarLayout {
  const titleTop = BAR.titleTop;
  const barTop = titleTop + BAR.gapTitleToBar;
  const fixedBelowBar = 2 * BAR.textGap + BAR.lowOffset + BAR.labelHalf + BAR.bottomMargin;
  const itemHeight = Math.max(BAR.minItemHeight, slotHeight - barTop - fixedBelowBar);

  const maxLabelCenter = barTop + BAR.highOffset;
  const minLabelCenter = barTop + itemHeight + 2 * BAR.textGap + BAR.lowOffset;

  return {
    titleTop: titleTop + BAR.titleHalf,
    titleBottom: titleTop + 2 * BAR.titleHalf,
    maxLabelTop: maxLabelCenter - BAR.labelHalf,
    maxLabelBottom: maxLabelCenter + BAR.labelHalf,
    barTop,
    minLabelTop: minLabelCenter - BAR.labelHalf,
    minLabelBottom: minLabelCenter + BAR.labelHalf,
    itemHeight,
  };
}

/**
 * The time-frequency map of `spectrogram` styled for print: the app's own option with each peak
 * line carrying its badge number alone (the frequencies are on the profile above), badges spread
 * vertically clear of one another, and the colour scale as a plain, labelled legend.
 */
export function printSpectrogramOption(
  spectrogram: Spectrogram,
  peaks: PsdPeaks | null,
  maxFreq: number,
  theme: ChartTheme,
  size: { width: number; height: number },
): EChartsCoreOption {
  const option = stripInteraction(spectrogramOption(spectrogram, peaks, maxFreq, theme));
  const grid: Obj = { ...(option.grid as Obj), ...GRID };
  const gridLeft = Number(grid.left ?? 0);
  const gridRight = Number(grid.right ?? 0);
  const plotWidth = size.width - gridLeft - gridRight;
  const marked = (peaks?.peaks ?? []).filter((peak) => peak.freq <= maxFreq);
  const xs = marked.map((peak) => gridLeft + (peak.freq / maxFreq) * plotWidth);
  const levels = stackBadges(xs);
  const lifted = Math.max(0, ...levels) * LABEL_LIFT;

  const series = (option.series as Obj[]).map((s) => ({ ...s }));
  const markLine = series[0]?.markLine as { data: Obj[] } | undefined;
  if (markLine) {
    markLine.data = markLine.data.map((line, index) => {
      const label = line.label as Obj;
      const rich = (label.rich as Obj).index as Obj;
      return {
        ...line,
        label: {
          ...label,
          formatter: `{index|${index + 1}}`,
          offset: [(label.offset as number[])[0], -levels[index] * LABEL_LIFT],
          rich: { index: { ...rich, fontSize: PRINT_FONT.small } },
        },
      };
    });
  }

  const visualMapSource = option.visualMap as Obj;
  const formatter = visualMapSource.formatter as (value: number) => string;
  const vmMin = Number(visualMapSource.min);
  const vmMax = Number(visualMapSource.max);
  const bar = colorBarLayout(size.height);

  return {
    ...option,
    grid: { ...grid, top: GRID.top + lifted },
    visualMap: {
      ...visualMapSource,
      calculable: false,
      top: bar.barTop,
      itemHeight: bar.itemHeight,
      text: [formatter(vmMax), formatter(vmMin)],
      textGap: BAR.textGap,
      textStyle: { color: theme.muted, fontSize: PRINT_FONT.small },
    },
    title: {
      text: COLOR_BAR_TITLE,
      right: 0,
      top: BAR.titleTop,
      textAlign: "right",
      textStyle: { color: theme.muted, fontSize: PRINT_FONT.small, fontWeight: "normal" },
    },
    xAxis: printAxes(option.xAxis),
    yAxis: printAxes(option.yAxis),
    series,
  };
}
