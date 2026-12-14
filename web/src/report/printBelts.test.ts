import { describe, expect, it } from "vitest";

import type { BeltsResult } from "@/lib/generated/BeltsResult";
import { beltsResult } from "@/test/fixtures";
import { manyPeaksBeltsResult } from "@/test/belts";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { BeltsReportData } from "./beltsData";
import { lightChartTheme } from "./lightTheme";
import { labelBoxesOverlap, type LabelBox } from "./printChart";
import { printBeltsOption, type BeltsChart } from "./printBelts";

const theme: ChartTheme = lightChartTheme();

const sizes: Record<BeltsChart, { width: number; height: number }> = {
  profile: { width: 825, height: 440 },
  cross: { width: 495, height: 440 },
};

type Obj = Record<string, unknown>;

function dataFor(result: BeltsResult): BeltsReportData {
  return { result } as BeltsReportData;
}

const data = () => dataFor(beltsResult());
const printed = (chart: BeltsChart, input = data()) =>
  printBeltsOption(chart, input, theme, sizes[chart]) as unknown as Obj;

const asArray = (value: unknown): Obj[] => (Array.isArray(value) ? (value as Obj[]) : value ? [value as Obj] : []);
const axesOf = (option: Obj): Obj[] => (["xAxis", "yAxis"] as const).flatMap((key) => asArray(option[key]));
const legendsOf = (option: Obj): Obj[] => asArray(option.legend);

/** Plain text of a rich-text badge formatter, e.g. "{badge|A α}" -> "A α". */
const plainText = (formatter: string) => formatter.replace(/\{\w+\|/g, "").replace(/\}/g, "");

/** Every peak badge's box of `option`, from its own axes, grid and markPoint geometry. */
function badgeBoxes(option: Obj, size: { width: number; height: number }): { text: string; box: LabelBox }[] {
  const grid = option.grid as { top: number; left: number; right: number; bottom: number };
  const plotWidth = size.width - grid.left - grid.right;
  const plotHeight = size.height - grid.top - grid.bottom;
  const xAxis = asArray(option.xAxis)[0] as Obj;
  const yAxis = asArray(option.yAxis)[0] as Obj;
  const xMin = Number(xAxis.min ?? 0);
  const xMax = Number(xAxis.max ?? xMin + 1);
  const yMin = Number(yAxis.min ?? 0);
  const yMax = Number(yAxis.max ?? yMin + 1);
  const xOf = (v: number) => grid.left + ((v - xMin) / (xMax - xMin)) * plotWidth;
  const yOf = (v: number) => grid.top + (1 - (v - yMin) / (yMax - yMin)) * plotHeight;
  const out: { text: string; box: LabelBox }[] = [];
  for (const shown of option.series as Obj[]) {
    const markPoint = shown.markPoint as { data?: Obj[]; symbolSize?: number } | undefined;
    if (!markPoint?.data) continue;
    const symbolRadius = Number(markPoint.symbolSize ?? 6) / 2;
    for (const point of markPoint.data) {
      const coord = point.coord as number[];
      const label = point.label as Obj;
      const text = plainText(String(label.formatter ?? ""));
      const rich = (label.rich as Obj | undefined)?.badge as Obj | undefined;
      const padding = (rich?.padding as number[] | undefined) ?? [1, 5];
      const fontSize = Number(label.fontSize ?? 10);
      const width = text.length * fontSize * 0.58 + 2 * padding[1];
      const height = fontSize + 2 * padding[0];
      const offset = (label.offset as number[] | undefined)?.[1] ?? 0;
      const y = yOf(coord[1]) - symbolRadius - 5 + offset;
      const x = xOf(coord[0]);
      out.push({ text, box: { x0: x - width / 2, x1: x + width / 2, y0: y - height, y1: y } });
    }
  }
  return out;
}

const expectDisjoint = (boxes: LabelBox[]) => {
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      expect(labelBoxesOverlap(boxes[i], boxes[j])).toBe(false);
    }
  }
};

describe("printBeltsOption on every chart", () => {
  const charts: BeltsChart[] = ["profile", "cross"];

  it.each(charts)("has no interactive parts, no animation and 10 or 12 pt type on %s", (chart) => {
    const option = printed(chart);
    expect(option.toolbox).toBeUndefined();
    expect(option.dataZoom).toBeUndefined();
    expect(option.brush).toBeUndefined();
    expect(option.tooltip).toBeUndefined();
    expect(option.animation).toBe(false);
    for (const axis of axesOf(option)) {
      expect([10, 12]).toContain((axis.nameTextStyle as Obj).fontSize);
      expect([10, 12]).toContain((axis.axisLabel as Obj).fontSize);
    }
    for (const legend of legendsOf(option)) {
      expect([10, 12]).toContain((legend.textStyle as Obj).fontSize);
      expect(legend.type).toBe("plain");
    }
  });
});

describe("printBeltsOption on the belt profile", () => {
  it("keeps the two belt series named and coloured", () => {
    const option = printed("profile");
    const series = option.series as { name: string; color: string }[];
    expect(series.map((s) => s.name)).toEqual(["Belt A", "Belt B"]);
    expect(new Set(series.map((s) => s.color)).size).toBe(2);
  });

  it("keeps the paired peaks' letters and the unpaired peaks' numbers", () => {
    const boxes = badgeBoxes(printed("profile"), sizes.profile);
    expect(boxes.map((b) => b.text).sort()).toEqual(["A α", "A β", "B 1", "B α", "B β"]);
  });

  it("keeps badge boxes pairwise disjoint on the real-shaped fixture (3 pairs)", () => {
    const option = printed("profile", dataFor(manyPeaksBeltsResult(3)));
    const boxes = badgeBoxes(option, sizes.profile);
    expect(boxes.length).toBe(6);
    expectDisjoint(boxes.map((b) => b.box));
  });

  it("keeps badge boxes pairwise disjoint on a crowded fixture (12 pairs, 4 unpaired)", () => {
    const option = printed("profile", dataFor(manyPeaksBeltsResult(12, 2, 2)));
    const boxes = badgeBoxes(option, sizes.profile);
    expect(boxes.length).toBe(28);
    expectDisjoint(boxes.map((b) => b.box));
  });

  it("keeps the highest badge clear of the legend row", () => {
    const option = printed("profile", dataFor(manyPeaksBeltsResult(12, 2, 2)));
    const boxes = badgeBoxes(option, sizes.profile);
    const legend = legendsOf(option)[0];
    const legendBottom = Number(legend.top ?? 0) + (Number((legend.textStyle as Obj).fontSize) + 2) + 2 * 5;
    expect(Math.min(...boxes.map((b) => b.box.y0))).toBeGreaterThanOrEqual(legendBottom);
  });

  it("draws no paired markers when no peaks were paired, and keeps unpaired numbers", () => {
    const noPairs = manyPeaksBeltsResult(0, 2, 1);
    const option = printed("profile", dataFor(noPairs));
    const boxes = badgeBoxes(option, sizes.profile);
    expect(boxes.map((b) => b.text).sort()).toEqual(["A 1", "A 2", "B 3"]);
  });

  it("draws no markers at all when there are no pairs and no unpaired peaks", () => {
    const bare = manyPeaksBeltsResult(0, 0, 0);
    expect(() => printed("profile", dataFor(bare))).not.toThrow();
    expect(badgeBoxes(printed("profile", dataFor(bare)), sizes.profile)).toHaveLength(0);
  });

  it("stretches the y axis to the curve's own tallest point, not just its badged peaks", () => {
    const result = manyPeaksBeltsResult(2, 0, 0);
    const noisePoint = result.freqs.length - 1;
    const highestBadge = Math.max(...result.a.psd, ...result.b.psd);
    result.a.psd = [...result.a.psd];
    result.a.psd[noisePoint] = highestBadge * 10;
    const option = printed("profile", dataFor(result));
    const yAxis = asArray(option.yAxis)[0] as Obj;
    expect(Number(yAxis.max)).toBeGreaterThanOrEqual(result.a.psd[noisePoint]);
  });
});

describe("printBeltsOption on the cross-belts comparison", () => {
  it("lists the ideal line and the good zone, drawn as a dashed line and a shaded square", () => {
    const option = printed("cross");
    const legend = legendsOf(option)[0];
    expect(legend.data).toEqual(["Ideal line", "Good zone"]);
    const series = option.series as { name: string; lineStyle?: Obj; areaStyle?: Obj }[];
    const ideal = series.find((s) => s.name === "Ideal line")!;
    expect(ideal.lineStyle?.type).toBe("dashed");
    const zone = series.find((s) => s.name === "Good zone")!;
    expect(zone.areaStyle).toBeDefined();
  });

  it("keeps the axes square-ish as the page draws them", () => {
    const option = printed("cross");
    const grid = option.grid as { top: number; left: number; right: number; bottom: number };
    const plotWidth = sizes.cross.width - grid.left - grid.right;
    const plotHeight = sizes.cross.height - grid.top - grid.bottom;
    expect(Math.abs(plotWidth - plotHeight)).toBeLessThanOrEqual(2);
  });

  it("aligns the square plot to the top of a tall cell, just below the legend, instead of centring it", () => {
    const shortCell = printBeltsOption("cross", data(), theme, { width: 495, height: 440 }) as unknown as Obj;
    const tallCell = printBeltsOption("cross", data(), theme, { width: 495, height: 900 }) as unknown as Obj;
    const shortGrid = shortCell.grid as { top: number; left: number; right: number; bottom: number };
    const tallGrid = tallCell.grid as { top: number; left: number; right: number; bottom: number };

    // The extra room in the tall cell all goes below the plot; its top stays where the short
    // cell puts it, just below the legend.
    expect(tallGrid.top).toBe(shortGrid.top);
    expect(tallGrid.bottom).toBeGreaterThan(shortGrid.bottom);
  });

  it("keeps the paired peak labels from overlapping each other", () => {
    const option = printed("cross", dataFor(manyPeaksBeltsResult(12, 2, 2)));
    const boxes = badgeBoxes(option, sizes.cross);
    expect(boxes.length).toBeGreaterThan(0);
    expectDisjoint(boxes.map((b) => b.box));
  });

  it("draws no markers when there are no pairs and no unpaired peaks", () => {
    const bare = manyPeaksBeltsResult(0, 0, 0);
    expect(() => printed("cross", dataFor(bare))).not.toThrow();
    expect(badgeBoxes(printed("cross", dataFor(bare)), sizes.cross)).toHaveLength(0);
  });
});

describe("printBeltsOption does not mutate the shared result", () => {
  it("leaves the belts result untouched", () => {
    const result = beltsResult();
    const before = JSON.parse(JSON.stringify(result));
    printBeltsOption("profile", dataFor(result), theme, sizes.profile);
    printBeltsOption("cross", dataFor(result), theme, sizes.cross);
    expect(result).toEqual(before);
  });
});
