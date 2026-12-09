import { describe, expect, it } from "vitest";

import { angularProfilesOption } from "@/pages/session/vibrations/vibrationsOptions";
import { linspaceVibrationsResult, realisticVibrationsResult, vibrationsResult } from "@/test/vibrations";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { lightChartTheme } from "./lightTheme";
import { labelBoxesOverlap, type LabelBox } from "./printChart";
import {
  angularAxisNameBox,
  angularLegendBox,
  polarLabelBoxes,
  SPEED_BADGE_HEIGHT,
  SPEED_LEGEND_BOTTOM,
  speedPeakBadgeBoxes,
  speedZoneBadgeBoxes,
  printVibrationsOption,
  type VibrationsChart,
} from "./printVibrations";
import type { VibrationsReportData } from "./vibrationsData";

const theme: ChartTheme = lightChartTheme();

const sizes: Record<VibrationsChart, { width: number; height: number }> = {
  polarAngle: { width: 247, height: 300 },
  speed: { width: 494, height: 300 },
  angular: { width: 370, height: 300 },
  polarHeatmap: { width: 247, height: 300 },
  heatmap: { width: 494, height: 300 },
  motor: { width: 370, height: 300 },
};

type Obj = Record<string, unknown>;

function dataFor(result: ReturnType<typeof vibrationsResult>): VibrationsReportData {
  return { result, kinematics: "corexy", angularStep: null, maxFreq: 1000 } as VibrationsReportData;
}

const data = () => dataFor(vibrationsResult());
const printed = (chart: VibrationsChart, input = data()) =>
  printVibrationsOption(chart, input, theme, sizes[chart]) as unknown as Obj;

const asArray = (value: unknown): Obj[] => (Array.isArray(value) ? (value as Obj[]) : value ? [value as Obj] : []);
/**
 * Where the top edge of the tallest peak's two-line badge really lies, in pixels, from the
 * option's own axis bounds and grid. An unset bound falls back to what ECharts scales by
 * default: the max never sits below the data top, and with the default scale the min never
 * sits above zero for non-negative data. Independent of how the option derived its max.
 */
function badgeTop(option: Obj, values: number[], size: { width: number; height: number }): number {
  const grid = option.grid as { top: number; bottom: number };
  const axis = asArray(option.yAxis)[1] as Obj;
  const top = Math.max(...values);
  const max = Number(axis.max ?? top);
  const min = Number(axis.min ?? Math.min(0, ...values));
  const plot = size.height - grid.top - grid.bottom;
  return grid.top + (1 - (top - min) / (max - min)) * plot - SPEED_BADGE_HEIGHT;
}
/** The series carrying `key`, which the chart under test always draws. */
function seriesWith(option: Obj, key: string): Obj {
  const found = (option.series as Obj[]).find((series) => series[key] !== undefined);
  expect(found).toBeDefined();
  return found as Obj;
}
const axesOf = (option: Obj): Obj[] =>
  (["xAxis", "yAxis", "angleAxis", "radiusAxis"] as const).flatMap((key) => asArray(option[key]));
const legendsOf = (option: Obj): Obj[] => asArray(option.legend);

describe("printVibrationsOption on every chart", () => {
  const charts: VibrationsChart[] = ["polarAngle", "speed", "angular", "polarHeatmap", "heatmap", "motor"];

  it.each(charts)("has no interactive parts, no animation and 10 pt type on %s", (chart) => {
    const option = printed(chart);
    expect(option.toolbox).toBeUndefined();
    expect(option.dataZoom).toBeUndefined();
    expect(option.brush).toBeUndefined();
    expect(option.tooltip).toBeUndefined();
    expect(option.animation).toBe(false);
    for (const axis of axesOf(option)) {
      expect((axis.nameTextStyle as Obj).fontSize).toBe(10);
      expect((axis.axisLabel as Obj).fontSize).toBe(10);
    }
    for (const legend of legendsOf(option)) {
      expect((legend.textStyle as Obj).fontSize).toBe(10);
    }
  });
});

describe("printVibrationsOption on the speed profile", () => {
  const marks = () =>
    ((seriesWith(printed("speed"), "markPoint").markPoint as Obj).data as Obj[]).map((d) => d.label as Obj);

  it("labels each peak with its badge number over the peak's speed, in the order of the peaks", () => {
    expect(marks().map((label) => label.formatter)).toEqual(["{index|1}\n{v|40}", "{index|2}\n{v|80}"]);
  });

  it("keeps the legend plain so long names do not scroll away", () => {
    for (const legend of legendsOf(printed("speed"))) expect(legend.type).toBe("plain");
  });

  it("derives the badge height and legend bottom from the option itself", () => {
    const option = printed("speed");
    const legend = legendsOf(option)[0];
    // The legend sits at the top of the option: its bottom is one text line plus padding.
    expect(SPEED_LEGEND_BOTTOM).toBe(
      Number(legend.top ?? 0) + (Number((legend.textStyle as Obj).fontSize) + 2) + 2 * 5,
    );

    const markPoint = seriesWith(option, "markPoint").markPoint as Obj;
    const label = (markPoint.data as Obj[])[0].label as Obj;
    const rich = label.rich as Obj;
    // The two text lines: the number line at the default line height, the speed line at its own.
    const textPart = Number((rich.index as Obj).fontSize) + 2 + Number((rich.v as Obj).lineHeight);
    // Plus the marker the badge sits over and the gaps above it: ECharts' default label distance
    // of 5 px, the marker radius from the option's symbol size, and the label offset.
    expect(SPEED_BADGE_HEIGHT).toBe(
      textPart + 5 + Number(markPoint.symbolSize) / 2 + Math.abs((label.offset as number[])[1]),
    );
  });

  it("keeps the tallest peak badge below the legend with a zero baseline", () => {
    const zeroBased = dataFor(
      vibrationsResult({
        speeds: [20, 40, 60, 80],
        vibration_metric: [0, 1.2, 0.4, 2.5],
        peaks: [1, 3],
        peak_speeds: [40, 80],
      }),
    );
    expect(
      badgeTop(printed("speed", zeroBased), zeroBased.result.vibration_metric, sizes.speed),
    ).toBeGreaterThanOrEqual(SPEED_LEGEND_BOTTOM);
  });

  it("keeps the tallest peak badge below the legend on a flat metric", () => {
    const flat = dataFor(
      vibrationsResult({
        speeds: [20, 40, 60],
        speed_min: [1, 1, 1],
        speed_max: [2, 2, 2],
        speed_variance: [0.5, 0.5, 0.5],
        vibration_metric: [0.9, 1.0, 0.9],
        peaks: [1],
        peak_speeds: [40],
      }),
    );
    expect(badgeTop(printed("speed", flat), flat.result.vibration_metric, sizes.speed)).toBeGreaterThanOrEqual(
      SPEED_LEGEND_BOTTOM,
    );
  });

  it("keeps the tallest peak badge below the legend with values far above zero", () => {
    const offset = dataFor(
      vibrationsResult({
        speeds: [20, 40, 60, 80],
        vibration_metric: [99.5, 100, 99.6, 99.7],
        peaks: [1],
        peak_speeds: [40],
      }),
    );
    expect(badgeTop(printed("speed", offset), offset.result.vibration_metric, sizes.speed)).toBeGreaterThanOrEqual(
      SPEED_LEGEND_BOTTOM,
    );
  });

  it("keeps neighbouring peak badges below the legend when peaks sit 8 mm/s apart", () => {
    const close = dataFor(
      vibrationsResult({
        speeds: [10, 18, 26, 34, 50],
        speed_min: [1, 1, 1, 1, 1],
        speed_max: [2, 2, 2, 2, 2],
        speed_variance: [0.5, 0.5, 0.5, 0.5, 0.5],
        vibration_metric: [0.3, 1.5, 1.2, 0.4, 0.3],
        peaks: [1, 2],
        peak_speeds: [18, 26],
      }),
    );
    expect(badgeTop(printed("speed", close), close.result.vibration_metric, sizes.speed)).toBeGreaterThanOrEqual(
      SPEED_LEGEND_BOTTOM,
    );
  });

  it("keeps the good zones' numbers on their bands", () => {
    const areas = (printed("speed").series as Obj[]).flatMap((s) =>
      s.markArea ? ((s.markArea as Obj).data as unknown[][]) : [],
    );
    expect(areas).toHaveLength(1);
    expect(areas[0][0]).toMatchObject({ name: "{zone|1}" });
  });
});

describe("printVibrationsOption on the angular profiles", () => {
  const majors = () =>
    asArray(angularProfilesOption(vibrationsResult(), "corexy", theme, []).legend)[0].data as string[];

  it("draws only the four main angles the page lists first", () => {
    const option = printed("angular");
    expect((option.series as Obj[]).map((s) => s.name)).toEqual(majors());
    expect(option.color as unknown[]).toHaveLength(majors().length);
  });

  it("lists those four in a single legend with no hidden series", () => {
    const legends = legendsOf(printed("angular"));
    expect(legends).toHaveLength(1);
    expect(legends[0].data).toEqual(majors());
    expect(legends[0].selected).toBeUndefined();
  });
});

describe("printVibrationsOption on the heatmap", () => {
  const lines = () => (seriesWith(printed("heatmap"), "markLine").markLine as Obj).data as Obj[];

  it("draws each peak as a white dashed line with a numbered red badge at the top", () => {
    const entries = lines();
    expect(entries).toHaveLength(2);
    for (const [index, entry] of entries.entries()) {
      expect(entry.lineStyle).toMatchObject({ color: "#ffffff", type: "dashed" });
      expect(Number((entry.lineStyle as Obj).opacity)).toBeGreaterThanOrEqual(0.8);
      expect((entry.label as Obj).formatter).toBe(`{index|${index + 1}}`);
      expect((entry.label as Obj).position).toBe("end");
    }
    expect(JSON.stringify(entries)).not.toContain("Peak");
  });

  it("keeps the narrow colour bar clear of the axis name", () => {
    const option = printed("heatmap");
    expect(Number((option.visualMap as Obj).itemWidth)).toBeLessThanOrEqual(12);
    expect(Number((option.grid as Obj).right)).toBeGreaterThanOrEqual(60);
  });
});

describe("printVibrationsOption on the polar heatmap", () => {
  it("lays the colour bar out horizontally under the circle", () => {
    const visualMap = printed("polarHeatmap").visualMap as Obj;
    expect(visualMap.orient).toBe("horizontal");
    expect(visualMap.left).toBe("center");
    expect(visualMap.bottom).toBeDefined();
  });

  it("fills the 247 x 300 cell with the circle above the bar", () => {
    const size = sizes.polarHeatmap;
    const polar = printed("polarHeatmap").polar as { radius: number; center: [number, number] };
    expect(polar.radius * 2).toBeGreaterThanOrEqual(0.9 * (size.width - 40));
    expect(polar.center[0]).toBeCloseTo(size.width / 2, 0);
    expect(polar.center[1] - polar.radius).toBeGreaterThanOrEqual(0);
    expect(polar.center[1] + polar.radius).toBeLessThan(size.height - 40);
  });

  it("never draws a negative circle in a tiny cell", () => {
    const option = printVibrationsOption("polarHeatmap", data(), theme, { width: 30, height: 60 }) as unknown as Obj;
    expect((option.polar as { radius: number }).radius).toBeGreaterThanOrEqual(0);
  });

  it("labels the angles every 30 degrees but keeps the 15 degree spokes", () => {
    const option = printed("polarHeatmap");
    expect((option.angleAxis as Obj).interval).toBe(30);
    const scale = (option.series as Obj[]).find((s) => s.name === "Scale");
    expect(scale).toBeDefined();
    const children = (
      (scale as Obj).renderItem as (
        params: unknown,
        api: { coord: (value: number[]) => number[] },
      ) => { children: Obj[] }
    )({ dataIndex: 0 }, { coord: ([radius, angle]) => [radius, angle] }).children;
    // Every spoke and the scale axis itself start at the axis origin; the tick marks do not.
    const fromCentre = children.filter(
      (child) => child.type === "line" && (child.shape as Obj).x1 === 0 && (child.shape as Obj).y1 === 25,
    );
    expect(fromCentre.length).toBeGreaterThanOrEqual(24);
  });

  it("labels only every second ring of the speed scale", () => {
    const option = printed("polarHeatmap", dataFor(linspaceVibrationsResult()));
    const scale = (option.series as Obj[]).find((s) => s.name === "Scale");
    const children = (
      (scale as Obj).renderItem as (
        params: unknown,
        api: { coord: (value: number[]) => number[] },
      ) => { children: Obj[] }
    )({ dataIndex: 0 }, { coord: ([radius, angle]) => [radius, angle] }).children;
    // Speeds up to 100 mm/s draw rings every 25 mm/s, so four rings carry two labels.
    expect(children.filter((child) => child.type === "text")).toHaveLength(2);
  });
});

describe("printVibrationsOption label placement", () => {
  const realistic = () => dataFor(realisticVibrationsResult());

  const expectDisjoint = (boxes: LabelBox[]) => {
    expect(boxes.length).toBeGreaterThan(0);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(labelBoxesOverlap(boxes[i], boxes[j])).toBe(false);
      }
    }
  };

  it("keeps the angular legend clear of the y axis name", () => {
    const option = printed("angular", realistic());
    expect(labelBoxesOverlap(angularLegendBox(option, sizes.angular), angularAxisNameBox(option))).toBe(false);
  });

  it("keeps the polar angle labels clear of each other and of the ring labels", () => {
    expectDisjoint(polarLabelBoxes(printed("polarAngle", realistic()), sizes.polarAngle));
  });

  it("keeps the polar heatmap scale labels clear of each other and of the angle labels", () => {
    expectDisjoint(polarLabelBoxes(printed("polarHeatmap", realistic()), sizes.polarHeatmap));
  });

  it("staggers peak badges a few mm/s apart so no two touch", () => {
    const tight = dataFor(
      vibrationsResult({
        speeds: [2, 13, 16, 21, 200],
        speed_min: [1, 1, 1, 1, 1],
        speed_max: [2, 2, 2, 2, 2],
        speed_variance: [0.5, 0.5, 0.5, 0.5, 0.5],
        vibration_metric: [0.3, 2.0, 1.9, 2.2, 0.3],
        peaks: [1, 2, 3],
        peak_speeds: [13, 16, 21],
      }),
    );
    const option = printed("speed", tight);
    const boxes = speedPeakBadgeBoxes(option, tight.result, sizes.speed);
    expect(boxes).toHaveLength(3);
    expectDisjoint(boxes);
    expect(Math.min(...boxes.map((box) => box.y0))).toBeGreaterThanOrEqual(SPEED_LEGEND_BOTTOM);
  });

  it("staggers the realistic run's close peaks without reaching the legend", () => {
    const option = printed("speed", realistic());
    const boxes = speedPeakBadgeBoxes(option, realistic().result, sizes.speed);
    expect(boxes).toHaveLength(6);
    expectDisjoint(boxes);
    expect(Math.min(...boxes.map((box) => box.y0))).toBeGreaterThanOrEqual(SPEED_LEGEND_BOTTOM);
  });

  it("nudges a good-zone badge clear of a neighbouring peak badge", () => {
    const pinched = dataFor(
      vibrationsResult({
        speeds: [10, 18, 26, 34, 50],
        speed_min: [1, 1, 1, 1, 1],
        speed_max: [2, 2, 2, 2, 2],
        speed_variance: [0.5, 0.5, 0.5, 0.5, 0.5],
        vibration_metric: [0.3, 1.5, 1.2, 0.4, 0.3],
        peaks: [1, 2],
        peak_speeds: [18, 26],
        good_speeds: [{ start: 1, end: 2, energy: 1 }],
      }),
    );
    const option = printed("speed", pinched);
    const peakBoxes = speedPeakBadgeBoxes(option, pinched.result, sizes.speed);
    const zoneBoxes = speedZoneBadgeBoxes(option, pinched.result, sizes.speed);
    expect(zoneBoxes).toHaveLength(1);
    // The nudge really engaged: the zone's area item carries a downward label offset.
    const areas = (seriesWith(option, "markArea").markArea as Obj).data as [Obj, Obj][];
    expect(Number(((areas[0][0].label as Obj).offset as number[])[1])).toBeGreaterThan(0);
    expectDisjoint([...peakBoxes, ...zoneBoxes]);
  });
});

describe("printVibrationsOption on the polar angle chart", () => {
  it("does not repeat the symmetry value its heading already shows", () => {
    expect(JSON.stringify(printed("polarAngle").title ?? {})).not.toContain("81.8");
  });
});

describe("printVibrationsOption on the motor profile", () => {
  it("keeps the legend samples tiny", () => {
    for (const legend of legendsOf(printed("motor"))) {
      expect(Number(legend.itemWidth)).toBeLessThanOrEqual(8);
      expect(Number(legend.itemHeight)).toBeLessThanOrEqual(8);
    }
  });

  it("throws when there is no motor profile to draw", () => {
    expect(() => printed("motor", dataFor(vibrationsResult({ motor: null })))).toThrow();
  });
});

describe("printVibrationsOption without markers", () => {
  const bare = () =>
    dataFor(
      vibrationsResult({
        speeds: [50],
        peaks: [],
        peak_speeds: [],
        good_speeds: [],
        grid: [[0]],
      }),
    );

  it("draws the speed profile and the heatmaps without markers and without errors", () => {
    expect(() => printed("speed", bare())).not.toThrow();
    expect(() => printed("heatmap", bare())).not.toThrow();
    expect(() => printed("polarHeatmap", bare())).not.toThrow();
    const speedMarks = ((seriesWith(printed("speed", bare()), "markPoint").markPoint as Obj).data as Obj[]) ?? [];
    expect(speedMarks).toHaveLength(0);
    const heatMarks = ((seriesWith(printed("heatmap", bare()), "markLine").markLine as Obj).data as Obj[]) ?? [];
    expect(heatMarks).toHaveLength(0);
  });
});
