import { describe, expect, it } from "vitest";

import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import { spectrogram } from "@/test/fixtures";

import { lightChartTheme } from "./lightTheme";
import { printSpectrogramOption } from "./printSpectrogram";

const theme = lightChartTheme();

const peaks: PsdPeaks = {
  peaks: [
    { freq: 1.4, level: 5, above_effect: false },
    { freq: 3, level: 7, above_effect: true },
  ],
  detect_threshold: 1,
  effect_threshold: 3,
};

interface Option {
  animation: boolean;
  tooltip?: unknown;
  textStyle: { fontSize: number };
  grid: { top: number; bottom: number };
  visualMap: { calculable: boolean; textStyle: { fontSize: number } };
  xAxis: { nameTextStyle: { fontSize: number }; axisLabel: { fontSize: number } };
  yAxis: { nameTextStyle: { fontSize: number }; axisLabel: { fontSize: number } };
  series: {
    markLine?: {
      data: { label: { formatter: string; offset: [number, number]; rich: Record<string, unknown> } }[];
    };
  }[];
}

const option = (p: PsdPeaks | null = peaks) =>
  printSpectrogramOption(spectrogram(), p, 200, theme) as unknown as Option;

describe("printSpectrogramOption", () => {
  it("labels each peak line with its badge number alone", () => {
    const labels = option().series[0].markLine?.data.map((d) => d.label) ?? [];
    expect(labels.map((label) => label.formatter)).toEqual(["{index|1}", "{index|2}"]);
    expect(labels.every((label) => label.offset[1] === 0)).toBe(true);
    expect(labels.every((label) => Object.keys(label.rich).length === 1)).toBe(true);
  });

  it("keeps the colour scale as a plain legend", () => {
    expect(option().visualMap.calculable).toBe(false);
    expect(option().visualMap.textStyle.fontSize).toBe(10);
  });

  it("has no tooltip and no animation", () => {
    expect(option().tooltip).toBeUndefined();
    expect(option().animation).toBe(false);
  });

  it("leaves no room above the plot for lifted labels", () => {
    expect(option().grid.top).toBeLessThanOrEqual(30);
  });

  it("uses the report's type sizes", () => {
    const printed = option(null);
    expect(printed.textStyle.fontSize).toBe(12);
    expect(printed.xAxis.nameTextStyle.fontSize).toBe(12);
    expect(printed.yAxis.axisLabel.fontSize).toBe(10);
  });
});
