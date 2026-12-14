import { describe, expect, it } from "vitest";

import { interp } from "@/components/charts/common";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import { analysis, recommendation } from "@/test/fixtures";

import { labelBoxesOverlap, plainText } from "./printChart";
import { lightChartTheme } from "./lightTheme";
import {
  LABEL_OFFSET,
  legendBoxExtent,
  legendHeight,
  liftPeakLabels,
  peakLabelBox,
  printPsdOption,
  type PeakLabel,
} from "./printPsd";
import type { ReportChart } from "./reportData";

const theme = lightChartTheme();
const size = { width: 560, height: 300 };
const rec = recommendation();

const peaks: PsdPeaks = {
  peaks: [
    { freq: 40, level: 5, above_effect: true },
    { freq: 42, level: 4.5, above_effect: false },
    { freq: 120, level: 2, above_effect: false },
  ],
  detect_threshold: 1,
  effect_threshold: 3,
};

/** The fixture's chip with peaks on its one probe point, so the chart carries peak labels and bands. */
function chipChart(freqBins = [5, 5.2, 5.4]): ReportChart {
  const chip = analysis().per_chip[0];
  const [point, data] = chip.datasets[0];
  const withPeaks: ChipAnalysis = {
    ...chip,
    datasets: [[point, { ...data, freq_bins: freqBins }]],
    peaks: [[point, peaks]],
  };
  return { kind: "chip", chip: withPeaks, recommendation: rec };
}

/** A chip recorded at two probe points, each with its own peaks, as a multi-point session has. */
function twoPointChart(): ReportChart {
  const chip = analysis().per_chip[0];
  const [, data] = chip.datasets[0];
  const withPoints: ChipAnalysis = {
    ...chip,
    datasets: [
      [0, data],
      [1, { ...data, psd_sum: [6, 8, 10] }],
    ],
    peaks: [
      [0, peaks],
      [1, peaks],
    ],
  };
  return { kind: "chip", chip: withPoints, recommendation: rec };
}

interface Series {
  name: string;
  yAxisIndex?: number;
  color?: string;
  lineStyle?: { color: string; width: number; type: string | number[] };
  markLine?: { data: { xAxis?: number; yAxis?: number; lineStyle?: { type: string } }[] };
  markArea?: { data: unknown[] };
  markPoint?: {
    data: {
      coord: [number, number];
      label: { offset: [number, number]; fontSize: number; backgroundColor: string; formatter: string };
    }[];
  };
}

interface Legend {
  type: string;
  orient: string;
  backgroundColor: string;
  left?: number;
  right?: number;
  top?: number;
  itemWidth: number;
  itemHeight: number;
  itemStyle: { color: string };
  textStyle: { fontSize: number };
  data: (string | { name: string; icon: string })[];
}

interface Option {
  animation: boolean;
  toolbox?: unknown;
  dataZoom?: unknown;
  brush?: unknown;
  tooltip?: unknown;
  textStyle: { fontSize: number };
  grid: { top: number; left: number; right: number; bottom: number };
  legend: Legend[];
  series: Series[];
  xAxis: { nameTextStyle: { fontSize: number }; axisLabel: { fontSize: number } };
  yAxis: { max: number; interval: number }[];
}

const option = (chart: ReportChart, picked: string | null = "zv") =>
  printPsdOption(chart, picked, 200, theme, size) as unknown as Option;

const legendNames = (legend: Legend) => legend.data.map((entry) => (typeof entry === "string" ? entry : entry.name));

describe("printPsdOption", () => {
  const printed = option(chipChart());
  const curves = printed.series.filter((s) => s.name !== "Relax region" && s.name !== "Warning region");

  it("draws the measured curves, the fitted shapers and the picked shaper's applied curve", () => {
    expect(curves.map((s) => s.name)).toEqual(["X+Y+Z", "X", "Y", "Z", "zv", "mzv", "zv applied"]);
  });

  it("colours the measured curves in the Shake&Tune scheme with the sum on top", () => {
    const [sum, x, y, z] = curves;
    expect(sum.lineStyle?.color).toBe(theme.text);
    expect(x.lineStyle?.color).toBe("rgb(196, 40, 40)");
    expect(y.lineStyle?.color).toBe("rgb(36, 132, 56)");
    expect(z.lineStyle?.color).toBe("rgb(40, 88, 200)");
    expect(sum.lineStyle?.width).toBeGreaterThan(x.lineStyle?.width ?? 0);
  });

  it("gives each shaper its own colour and dash pattern and draws the picked one thicker", () => {
    const [zv, mzv] = curves.filter((s) => s.yAxisIndex === 1);
    expect(zv.lineStyle?.color).toBe("rgb(116, 71, 200)");
    expect(zv.lineStyle?.type).toEqual([6, 3]);
    expect(mzv.lineStyle?.color).toBe("rgb(0, 131, 144)");
    expect(mzv.lineStyle?.type).toEqual([12, 4]);
    expect(zv.lineStyle?.width).toBeGreaterThan(mzv.lineStyle?.width ?? 0);
  });

  it("draws the applied curve solid in its shaper's colour", () => {
    const applied = curves.find((s) => s.name === "zv applied");
    expect(applied?.lineStyle?.color).toBe("rgb(116, 71, 200)");
    expect(applied?.lineStyle?.type).toBe("solid");
  });

  it("leaves the applied curve out without a pick", () => {
    const names = option(chipChart(), null).series.map((s) => s.name);
    expect(names).not.toContain("zv applied");
  });

  it("keeps the threshold lines dashed and drops the recommended-shaper marker", () => {
    const marked = printed.series.flatMap((s) => s.markLine?.data ?? []);
    expect(marked.some((m) => m.xAxis !== undefined)).toBe(false);
    expect(marked.map((m) => m.yAxis)).toEqual([peaks.detect_threshold, peaks.effect_threshold]);
    expect(marked.every((m) => m.lineStyle?.type === "dashed")).toBe(true);
  });

  it("puts two legend rows above the plot, one per group", () => {
    expect(printed.legend).toHaveLength(2);
    const [measured, shapers] = printed.legend;
    for (const legend of printed.legend) {
      expect(legend.orient).toBe("horizontal");
      expect(legend.backgroundColor).toBe("rgb(255, 255, 255)");
      expect(legend.textStyle.fontSize).toBe(10);
      expect(legend.itemStyle.color).toBe("transparent");
      expect(legend.itemWidth).toBe(28);
      expect(legend.itemHeight).toBe(8);
    }
    expect(legendNames(measured)).toEqual(["X+Y+Z", "X", "Y", "Z", "Relax region", "Warning region"]);
    expect(legendNames(shapers)).toEqual(["zv", "mzv", "zv applied"]);
  });

  it("draws the band entries as filled rectangles", () => {
    const bands = printed.legend[0].data.filter((entry) => typeof entry !== "string");
    expect(bands.map((band) => band.icon)).toEqual(["rect", "rect"]);
  });

  it("stacks both rows above the plot, clear of it, regardless of where the main peak falls", () => {
    for (const chart of [chipChart(), chipChart([150, 160, 170])]) {
      const printed = option(chart);
      const [measured, shapers] = printed.legend;
      expect(measured.left).toBeDefined();
      expect(measured.right).toBeUndefined();
      expect(shapers.left).toBe(measured.left);
      expect(shapers.top).toBeGreaterThanOrEqual((measured.top ?? 0) + legendHeight());
      expect((shapers.top ?? 0) + legendHeight()).toBeLessThanOrEqual(printed.grid.top);
    }
  });

  it("keeps a single legend row clear of the plot when there is no shaper legend", () => {
    const summed = analysis().summed;
    if (!summed) throw new Error("fixture has no summed PSD");
    const plain = option({ kind: "summed", summed, recommendation: null, peaks: null }, null);
    expect(plain.legend).toHaveLength(1);
    expect((plain.legend[0].top ?? 0) + legendHeight()).toBeLessThanOrEqual(plain.grid.top);
  });

  it("keeps every peak label clear of the legend above it, on a cluster of close peaks shaped like a real session", () => {
    // Shaped like a real session's Y axis profile: one dominant peak near the axis top and a
    // cluster of much smaller peaks close together in frequency, the one at 116.3 Hz among them.
    const crowdedPeaks: PsdPeaks = {
      peaks: [
        { freq: 37.7, level: 5, above_effect: true },
        { freq: 72.3, level: 0.9, above_effect: false },
        { freq: 100.6, level: 0.5, above_effect: false },
        { freq: 116.3, level: 0.55, above_effect: false },
        { freq: 124.2, level: 0.52, above_effect: false },
      ],
      detect_threshold: 1,
      effect_threshold: 3,
    };
    const chip = analysis().per_chip[0];
    const [point, data] = chip.datasets[0];
    const withPeaks: ChipAnalysis = {
      ...chip,
      datasets: [[point, { ...data, freq_bins: [5, 5.2, 5.4] }]],
      peaks: [[point, crowdedPeaks]],
    };
    const printed = option({ kind: "chip", chip: withPeaks, recommendation: rec });

    const legendBoxes = printed.legend.map((legend) => legendBoxExtent(legendNames(legend), legend.top ?? 0));
    const grid = printed.grid;
    const plotWidth = size.width - grid.left - grid.right;
    const plotHeight = size.height - grid.top - grid.bottom;
    const axisTop = printed.yAxis[0].max;
    const labelBoxes = printed.series
      .flatMap((s) => s.markPoint?.data ?? [])
      .map((pointData) => {
        const [freq, value] = pointData.coord;
        const x = grid.left + (freq / 200) * plotWidth;
        const y = grid.top + plotHeight - (value / axisTop) * plotHeight;
        const lift = LABEL_OFFSET.y - pointData.label.offset[1];
        return peakLabelBox({ x, y, text: plainText(pointData.label.formatter) }, lift);
      });
    expect(labelBoxes.length).toBe(crowdedPeaks.peaks.length);
    for (const label of labelBoxes) {
      for (const legend of legendBoxes) {
        expect(labelBoxesOverlap(label, legend)).toBe(false);
      }
    }
  });

  it("ends the left axis at the first tick above the highest measured value plus 5 %", () => {
    // The fixture's highest value is 5, so 5.25 rounds up to 6 on a step of 2.
    expect(printed.yAxis[0]).toMatchObject({ max: 6, interval: 2 });
  });

  it("shows the right axis as a full scale in fifths", () => {
    expect(printed.yAxis[1]).toMatchObject({ max: 1, interval: 0.2 });
  });

  it("places every peak label to the right of its peak, on a white backing", () => {
    const labels = printed.series.flatMap((s) => s.markPoint?.data ?? []).map((d) => d.label);
    expect(labels).toHaveLength(peaks.peaks.length);
    for (const label of labels) {
      expect(label.offset[0]).toBeGreaterThan(0);
      expect(label.fontSize).toBe(10);
      expect(label.backgroundColor).toBe("rgba(255,255,255,0.85)");
    }
  });

  it("has no interactive parts and no animation", () => {
    expect(printed.toolbox).toBeUndefined();
    expect(printed.dataZoom).toBeUndefined();
    expect(printed.brush).toBeUndefined();
    expect(printed.tooltip).toBeUndefined();
    expect(printed.animation).toBe(false);
  });

  it("uses the report's type sizes", () => {
    expect(printed.textStyle.fontSize).toBe(12);
    expect(printed.xAxis.nameTextStyle.fontSize).toBe(12);
    expect(printed.xAxis.axisLabel.fontSize).toBe(10);
  });
});

describe("printPsdOption on a multi-point chip", () => {
  const printed = option(twoPointChart());

  it("draws the first probe point only, under the plain axis names", () => {
    const curves = printed.series.filter((s) => s.name !== "Relax region" && s.name !== "Warning region");
    expect(curves.map((s) => s.name)).toEqual(["X+Y+Z", "X", "Y", "Z", "zv", "mzv"]);
    expect(legendNames(printed.legend[0])).toEqual(["X+Y+Z", "X", "Y", "Z", "Relax region", "Warning region"]);
  });

  it("keeps one set of peak labels", () => {
    const labels = printed.series.flatMap((s) => s.markPoint?.data ?? []);
    expect(labels).toHaveLength(peaks.peaks.length);
  });
});

describe("printPsdOption on a summed chart", () => {
  const summed = analysis().summed;
  if (!summed) throw new Error("fixture has no summed PSD");
  const printed = option({ kind: "summed", summed, recommendation: rec, peaks }, "zv");

  it("draws the shapers and the picked shaper's applied curve beside the measured ones", () => {
    expect(printed.series.map((s) => s.name)).toEqual(["X+Y+Z", "X", "Y", "Z", "zv", "mzv", "zv applied"]);
    expect(legendNames(printed.legend[0])).toEqual(["X+Y+Z", "X", "Y", "Z"]);
    expect(legendNames(printed.legend[1])).toEqual(["zv", "mzv", "zv applied"]);
    expect(printed.yAxis[1]).toMatchObject({ max: 1, interval: 0.2 });
  });

  it("marks the contributing chip's peaks at the summed curve's own level", () => {
    const marked = printed.series.flatMap((s) => s.markPoint?.data ?? []);
    expect(marked.map((m) => m.coord[0])).toEqual(peaks.peaks.map((p) => p.freq));
    expect(marked.map((m) => m.coord[1])).toEqual(peaks.peaks.map((p) => interp(summed.freq_bins, summed.psd, p.freq)));
  });

  it("leaves out the chip's thresholds and bands, which do not hold for the chips added up", () => {
    expect(printed.series.flatMap((s) => s.markLine?.data ?? [])).toEqual([]);
    expect(printed.series.map((s) => s.name)).not.toContain("Relax region");
  });

  it("names the sum X+Y+Z and shows no shaper or band entries without a recommendation", () => {
    const plain = option({ kind: "summed", summed, recommendation: null, peaks: null }, null);
    expect(plain.series.map((s) => s.name)).toEqual(["X+Y+Z", "X", "Y", "Z"]);
    expect(plain.legend).toHaveLength(1);
    expect(legendNames(plain.legend[0])).toEqual(["X+Y+Z", "X", "Y", "Z"]);
  });
});

describe("liftPeakLabels", () => {
  const crowded: PeakLabel[] = [
    { x: 100, y: 200, text: "1 40.0 Hz" },
    { x: 104, y: 120, text: "2 42.0 Hz" },
    { x: 108, y: 210, text: "3 44.0 Hz" },
    { x: 112, y: 160, text: "4 46.0 Hz" },
    { x: 400, y: 180, text: "5 120.0 Hz" },
  ];

  const overlap = (a: ReturnType<typeof peakLabelBox>, b: ReturnType<typeof peakLabelBox>) =>
    a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

  it("lifts each label only as far as it needs to clear the ones placed before", () => {
    const lifts = liftPeakLabels(crowded);
    const boxes = crowded.map((label, i) => peakLabelBox(label, lifts[i]));
    for (const [i, box] of boxes.entries()) {
      for (const [j, other] of boxes.entries()) {
        if (i !== j) expect(overlap(box, other)).toBe(false);
      }
    }
    // The highest peak is placed first and never moves.
    expect(lifts[1]).toBe(0);
    expect(lifts[4]).toBe(0);
  });
});
