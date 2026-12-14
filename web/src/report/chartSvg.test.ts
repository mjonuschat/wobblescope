import { describe, expect, it } from "vitest";

import { analysis } from "@/test/fixtures";
import type { ReportAxis, ReportChart } from "./reportData";
import { lightChartTheme } from "./lightTheme";
import { chartSvg } from "./chartSvg";

const theme = lightChartTheme();
const size = { width: 520, height: 260 };

function reportAxis(chart: ReportChart, pickedShaper: string | null): ReportAxis {
  return {
    axis: "X",
    heading: "Axis X frequency profile",
    chart,
    pickedShaper,
    spectrogram: null,
    maxFreq: 200,
    rows: [],
    note: null,
  };
}

function expectCleanChartSvg(svg: string) {
  expect(svg.startsWith("<svg")).toBe(true);
  expect(svg).toContain('width="520"');
  expect(svg).not.toContain("oklch");
  expect(svg).not.toContain("Reset zoom");
  expect(svg).not.toContain("Zoom");
}

describe("chartSvg", () => {
  it("renders a chip chart without interactive parts", () => {
    const a = analysis();
    const chip: ReportChart = { kind: "chip", chip: a.per_chip[0], recommendation: a.per_chip[0].recommendation };
    expectCleanChartSvg(chartSvg(reportAxis(chip, "mzv"), theme, size));
  });

  it("renders a summed chart without interactive parts", () => {
    const a = analysis();
    if (!a.summed) throw new Error("fixture has no summed PSD");
    const summed: ReportChart = { kind: "summed", summed: a.summed, recommendation: a.worst_case, peaks: null };
    expectCleanChartSvg(chartSvg(reportAxis(summed, null), theme, size));
  });
});
