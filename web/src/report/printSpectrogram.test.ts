import { describe, expect, it } from "vitest";

import { BADGE_HALF, LABEL_LIFT } from "@/components/charts/common";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import { spectrogram } from "@/test/fixtures";

import { lightChartTheme } from "./lightTheme";
import { badgeBox, colorBarLayout, COLOR_BAR_TITLE, printSpectrogramOption, stackBadges } from "./printSpectrogram";

const theme = lightChartTheme();
const size = { width: 560, height: 300 };

const peaks: PsdPeaks = {
  peaks: [
    { freq: 20, level: 5, above_effect: false },
    { freq: 170, level: 7, above_effect: true },
  ],
  detect_threshold: 1,
  effect_threshold: 3,
};

interface Option {
  animation: boolean;
  tooltip?: unknown;
  textStyle: { fontSize: number };
  grid: { top: number; bottom: number };
  title?: { text: string; top: number; textStyle: { color: string; fontSize: number } };
  visualMap: {
    calculable: boolean;
    top?: number;
    itemHeight?: number;
    text?: [string, string];
    textStyle: { fontSize: number; color: string };
  };
  xAxis: { nameTextStyle: { fontSize: number }; axisLabel: { fontSize: number } };
  yAxis: { nameTextStyle: { fontSize: number }; axisLabel: { fontSize: number } };
  series: {
    markLine?: {
      data: { label: { formatter: string; offset: [number, number]; rich: Record<string, unknown> } }[];
    };
  }[];
}

const option = (p: PsdPeaks | null = peaks, slot: { width: number; height: number } = size) =>
  printSpectrogramOption(spectrogram(), p, 200, theme, slot) as unknown as Option;

describe("printSpectrogramOption", () => {
  it("labels each peak line with its badge number alone", () => {
    const labels = option().series[0].markLine?.data.map((d) => d.label) ?? [];
    expect(labels.map((label) => label.formatter)).toEqual(["{index|1}", "{index|2}"]);
    expect(labels.every((label) => Object.keys(label.rich).length === 1)).toBe(true);
  });

  it("leaves peaks far enough apart on their own level", () => {
    const labels = option().series[0].markLine?.data.map((d) => d.label) ?? [];
    expect(labels.every((label) => label.offset[1] === 0)).toBe(true);
  });

  it("lifts a peak's badge clear of an earlier one it would otherwise touch", () => {
    const close: PsdPeaks = {
      peaks: [
        { freq: 60, level: 1, above_effect: false },
        { freq: 61, level: 1, above_effect: false },
      ],
      detect_threshold: 1,
      effect_threshold: 3,
    };
    const labels = option(close).series[0].markLine?.data.map((d) => d.label) ?? [];
    const lifts = labels.map((label) => label.offset[1]);
    expect(new Set(lifts).size).toBe(2);
    expect(Math.max(...lifts.map(Math.abs))).toBeGreaterThan(0);
  });

  it("leaves room above the plot for however many badges had to lift", () => {
    expect(option().grid.top).toBeLessThanOrEqual(30);
  });

  it("labels the colour bar with its range and a title", () => {
    const printed = option();
    expect(printed.visualMap.calculable).toBe(false);
    expect(printed.visualMap.text).toHaveLength(2);
    expect(printed.visualMap.text?.every((text) => text.length > 0)).toBe(true);
    expect(printed.visualMap.textStyle.fontSize).toBe(10);
    expect(printed.visualMap.textStyle.color).toBe(theme.muted);
    expect(printed.title?.text).toBe(COLOR_BAR_TITLE);
    expect(printed.title?.textStyle.fontSize).toBe(10);
    expect(printed.title?.textStyle.color).toBe(theme.muted);
  });

  it("sizes and places the colour bar and its title from the slot height, clear of each other", () => {
    for (const height of [140, 200, 300]) {
      const printed = option(peaks, { ...size, height });
      const bar = colorBarLayout(height);

      expect(printed.visualMap.top).toBe(bar.barTop);
      expect(printed.visualMap.itemHeight).toBe(bar.itemHeight);
      expect(bar.titleTop).toBeGreaterThanOrEqual(0);
      expect(bar.titleBottom).toBeLessThanOrEqual(bar.maxLabelTop);
      expect(bar.maxLabelBottom).toBeLessThanOrEqual(bar.minLabelTop);
      expect(bar.minLabelBottom).toBeLessThanOrEqual(height);
    }
  });

  it("has no tooltip and no animation", () => {
    expect(option().tooltip).toBeUndefined();
    expect(option().animation).toBe(false);
  });

  it("uses the report's type sizes", () => {
    const printed = option(null);
    expect(printed.textStyle.fontSize).toBe(12);
    expect(printed.xAxis.nameTextStyle.fontSize).toBe(12);
    expect(printed.yAxis.axisLabel.fontSize).toBe(10);
  });
});

describe("stackBadges", () => {
  it("gives three peaks within one badge width pairwise disjoint boxes", () => {
    const xs = [100, 100 + BADGE_HALF, 100 + 2 * BADGE_HALF];
    const levels = stackBadges(xs);
    const boxes = xs.map((x, index) => badgeBox(x, levels[index]));

    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const disjoint = a.x1 <= b.x0 || a.x0 >= b.x1 || a.y1 <= b.y0 || a.y0 >= b.y1;
        expect(disjoint).toBe(true);
      }
    }
  });

  it("leaves peaks a badge width or more apart on the same level", () => {
    const xs = [0, 1000];
    expect(stackBadges(xs)).toEqual([0, 0]);
  });

  it("lifts badges in whole steps of the shared label lift", () => {
    const xs = [0, 1, 2];
    const levels = stackBadges(xs);
    expect(levels.every((level) => Number.isInteger(level) && level >= 0)).toBe(true);

    const boxes = xs.map((x, index) => badgeBox(x, levels[index]));
    for (let i = 0; i < boxes.length; i++) {
      for (let j = 0; j < boxes.length; j++) {
        if (i !== j) expect(boxes[i].y1 - boxes[j].y1).toBe((levels[j] - levels[i]) * LABEL_LIFT);
      }
    }
  });
});
