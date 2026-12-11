import { describe, expect, it } from "vitest";

import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";
import type { SegmentCurves } from "@/lib/generated/SegmentCurves";
import { chipAxisColors } from "@/pages/stream/colors";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { AxesMapReportData } from "./axesMapData";
import { lightChartTheme } from "./lightTheme";
import { labelBoxesOverlap, type LabelBox } from "./printChart";
import { orientationSvg, printMovementOption } from "./printAxesMap";

const theme: ChartTheme = lightChartTheme();

type Obj = Record<string, unknown>;

const asArray = (value: unknown): Obj[] => (Array.isArray(value) ? (value as Obj[]) : value ? [value as Obj] : []);
const axesOf = (option: Obj): Obj[] => (["xAxis", "yAxis"] as const).flatMap((key) => asArray(option[key]));
const legendsOf = (option: Obj): Obj[] => asArray(option.legend);

/** Plain text of a rich-text badge formatter, e.g. "{letter|Z}\n{note|...}" -> "Z\n...". */
const plainText = (formatter: string) => formatter.replace(/\{\w+\|/g, "").replace(/\}/g, "");

/** A segment of `points` samples over `duration` seconds, each chip axis a half-sine bump peaking at `duration / 2`. */
function segment(duration: number, points: number, amplitudes: [number, number, number]): SegmentCurves {
  const t = Array.from({ length: points }, (_, i) => (duration * i) / (points - 1));
  const velocity = amplitudes.map((amplitude) =>
    t.map((time) => amplitude * Math.sin((Math.PI * time) / duration) + 0),
  ) as [number[], number[], number[]];
  return { t, velocity };
}

function axis(over: Partial<AxisMatch> = {}): AxisMatch {
  return {
    state: "measured",
    chip_axis: "X",
    negative: false,
    confidence: 0.95,
    tilt_deg: 1.7,
    peaks: [80, 2, 1],
    peak_velocity: 80,
    peak_time_s: 1,
    ...over,
  };
}

/** A result shaped like a real three-segment scan: two measured axes with a clean peak each, one virtual. */
function realAxesMapResult(): AxesMapResult {
  return {
    chip: "adxl345",
    state: "complete",
    map: "x, -z, y",
    configured_map: null,
    axes: [
      axis({ chip_axis: "X", confidence: 0.95, peak_velocity: 80, peak_time_s: 1 }),
      axis({ chip_axis: "Z", negative: true, confidence: 0.92, tilt_deg: 2.6, peak_velocity: -79, peak_time_s: 1 }),
      axis({
        state: "virtual",
        chip_axis: "Y",
        confidence: 0,
        tilt_deg: 0,
        peaks: [0, 0, 0],
        peak_velocity: 0,
        peak_time_s: 0,
      }),
    ],
    euler_deg: [90, 0, 0],
    rotation: [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    gravity: 9.812,
    noise: 120,
    noise_verdict: "Fine",
    quality: { status: "Ok", messages: [] },
    config_check: "does_not_match",
    curves: [segment(2, 41, [80, 3, 2]), segment(2, 41, [2, 3, -79]), segment(2, 41, [2, 2, 2])],
    core_version: "0.1.0",
  };
}

function dataFor(result: AxesMapResult): AxesMapReportData {
  return { result } as AxesMapReportData;
}

const CELL = { width: 1143, height: 430 };
const printed = (result = realAxesMapResult()) => printMovementOption(dataFor(result), theme, CELL) as unknown as Obj;

describe("printMovementOption", () => {
  it("has no interactive parts, no animation, and 10 or 12 pt axis and legend type", () => {
    const option = printed();
    expect(option.toolbox).toBeUndefined();
    expect(option.dataZoom).toBeUndefined();
    expect(option.brush).toBeUndefined();
    expect(option.tooltip).toBeUndefined();
    expect(option.animation).toBe(false);
    for (const axisOption of axesOf(option)) {
      expect([10, 12]).toContain((axisOption.nameTextStyle as Obj).fontSize);
      expect([10, 12]).toContain((axisOption.axisLabel as Obj).fontSize);
    }
    for (const legend of legendsOf(option)) {
      expect([10, 12]).toContain((legend.textStyle as Obj).fontSize);
      expect(legend.type).toBe("plain");
    }
  });

  it("keeps the three chip series named and coloured", () => {
    const option = printed();
    const series = option.series as { name: string; color: string }[];
    expect(series.map((s) => s.name)).toEqual(["Chip x", "Chip y", "Chip z"]);
    expect(series.map((s) => s.color)).toEqual([...chipAxisColors(theme)]);
  });

  it("keeps every zone's watermark letter and confidence note", () => {
    const option = printed();
    const series = option.series as Obj[];
    const markArea = series[0].markArea as { data: [Obj, Obj][] };
    const texts = markArea.data.map((pair) => plainText(String((pair[0].label as Obj).formatter)));
    expect(texts).toEqual(["X\nConfidence: 95%", "Y\nConfidence: 92%", "Z\nInferred\n(no signal on this axis)"]);
  });

  it("keeps an inferred zone's grey fill", () => {
    const option = printed();
    const series = option.series as Obj[];
    const markArea = series[0].markArea as { data: [Obj, Obj][] };
    const inferred = markArea.data[2][0].itemStyle as Obj;
    const measured = markArea.data[0][0].itemStyle as Obj;
    expect(inferred.color).not.toBe("transparent");
    expect(measured.color).toBe("transparent");
  });

  it("sets every peak label to 10 or 12 pt, the report's type sizes", () => {
    const option = printed();
    const labels = (option.series as Obj[]).flatMap((shown) => {
      const markPoint = shown.markPoint as { data?: Obj[] } | undefined;
      return markPoint?.data ?? [];
    });
    expect(labels.length).toBeGreaterThan(0);
    for (const point of labels) {
      expect([10, 12]).toContain((point.label as Obj).fontSize);
    }
  });

  describe("peak label placement", () => {
    /** ECharts' default label distance of a markPoint label positioned "top" or "bottom". */
    const LABEL_DISTANCE = 5;
    const SYMBOL_RADIUS = 4.5;
    const PEAK_FONT = 10;
    const LETTER_FONT = 56;
    const NOTE_FONT = 11;
    const LETTER_LINE = LETTER_FONT + 4;
    const NOTE_LINE = NOTE_FONT + 4;
    const estimateWidth = (text: string, fontSize: number) => text.length * fontSize * 0.58;

    // Three 2 s segments joined end to end.
    const SEGMENT_SECONDS_TOTAL = 6;

    function peakBoxes(option: Obj): LabelBox[] {
      const grid = option.grid as { top: number; left: number; right: number; bottom: number };
      const yAxis = (Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis) as Obj;
      const min = Number(yAxis.min);
      const max = Number(yAxis.max);
      const plotHeight = CELL.height - grid.top - grid.bottom;
      const plotWidth = CELL.width - grid.left - grid.right;
      const yOf = (value: number) => grid.top + (1 - (value - min) / (max - min)) * plotHeight;
      const xOf = (t: number) => grid.left + (t / SEGMENT_SECONDS_TOTAL) * plotWidth;
      const boxes: LabelBox[] = [];
      for (const shown of option.series as Obj[]) {
        const markPoint = shown.markPoint as { data?: Obj[] } | undefined;
        if (!markPoint?.data) continue;
        for (const point of markPoint.data) {
          const coord = point.coord as number[];
          const label = point.label as Obj;
          const text = String(label.formatter);
          const width = estimateWidth(text, PEAK_FONT);
          const height = PEAK_FONT + 2;
          const offset = (label.offset as number[] | undefined)?.[1] ?? 0;
          const y =
            yOf(coord[1]) +
            (coord[1] > 0 ? -SYMBOL_RADIUS - LABEL_DISTANCE + offset : SYMBOL_RADIUS + LABEL_DISTANCE + offset);
          const x = xOf(coord[0]);
          if (coord[1] > 0) boxes.push({ x0: x - width / 2, x1: x + width / 2, y0: y - height, y1: y });
          else boxes.push({ x0: x - width / 2, x1: x + width / 2, y0: y, y1: y + height });
        }
      }
      return boxes;
    }

    function watermarkBoxes(option: Obj): LabelBox[] {
      const grid = option.grid as { top: number; left: number; right: number; bottom: number };
      const plotHeight = CELL.height - grid.top - grid.bottom;
      const plotWidth = CELL.width - grid.left - grid.right;
      const xOf = (t: number) => grid.left + (t / SEGMENT_SECONDS_TOTAL) * plotWidth;
      const series = option.series as Obj[];
      const markArea = series[0].markArea as { data: [Obj, Obj][] };
      return markArea.data.map((pair) => {
        const formatter = String((pair[0].label as Obj).formatter);
        const lines = plainText(formatter).split("\n");
        const width = Math.max(
          estimateWidth(lines[0], LETTER_FONT),
          ...lines.slice(1).map((line) => estimateWidth(line, NOTE_FONT)),
        );
        const height = LETTER_LINE + (lines.length - 1) * NOTE_LINE;
        const centerX = (xOf(Number(pair[0].xAxis)) + xOf(Number(pair[1].xAxis))) / 2;
        const centerY = grid.top + plotHeight / 2;
        return { x0: centerX - width / 2, x1: centerX + width / 2, y0: centerY - height / 2, y1: centerY + height / 2 };
      });
    }

    it("keeps every peak label clear of every other peak label and of its zone's watermark, on the real-shaped fixture", () => {
      const option = printed();
      const peaks = peakBoxes(option);
      const watermarks = watermarkBoxes(option);
      expect(peaks.length).toBe(2);
      for (let i = 0; i < peaks.length; i += 1) {
        for (let j = i + 1; j < peaks.length; j += 1) {
          expect(labelBoxesOverlap(peaks[i], peaks[j])).toBe(false);
        }
        for (const watermark of watermarks) {
          expect(labelBoxesOverlap(peaks[i], watermark)).toBe(false);
        }
      }
    });
  });

  it("does not mutate the shared result", () => {
    const result = realAxesMapResult();
    const before = JSON.parse(JSON.stringify(result));
    printMovementOption(dataFor(result), theme, CELL);
    expect(result).toEqual(before);
  });
});

describe("orientationSvg", () => {
  const SPAN = 3;
  const SIZE = 330;

  function parse(svg: string): Document {
    return new DOMParser().parseFromString(svg, "image/svg+xml");
  }

  it("returns null when the result has no rotation", () => {
    const result = { ...realAxesMapResult(), rotation: null };
    expect(orientationSvg(dataFor(result), theme, SIZE)).toBeNull();
  });

  it("parses as an SVG of the given square size", () => {
    const svg = orientationSvg(dataFor(realAxesMapResult()), theme, SIZE)!;
    const doc = parse(svg);
    expect(doc.querySelector("parsererror")).toBeNull();
    const root = doc.documentElement;
    expect(root.tagName).toBe("svg");
    expect(root.getAttribute("width")).toBe(String(SIZE));
    expect(root.getAttribute("height")).toBe(String(SIZE));
  });

  it("holds three dashed machine lines labelled X, Y and Z, and three chip arrows at the page's own end points", () => {
    const data = dataFor(realAxesMapResult());
    const svg = orientationSvg(data, theme, SIZE)!;
    const doc = parse(svg);
    const lines = Array.from(doc.querySelectorAll("line"));
    const dashed = lines.filter((line) => line.getAttribute("stroke-dasharray"));
    const solid = lines.filter((line) => !line.getAttribute("stroke-dasharray"));
    expect(dashed.length).toBe(3);
    expect(solid.length).toBe(3);

    const scale = SIZE / SPAN;
    const center = SIZE / 2;

    const machineColor = theme.muted;
    const chipColors = chipAxisColors(theme);
    const machineLabels = ["X", "Y", "Z"];
    dashed.forEach((line, i) => {
      expect(line.getAttribute("stroke")).toBe(machineColor);
      expect(Number(line.getAttribute("x1"))).toBeCloseTo(center, 1);
      expect(Number(line.getAttribute("y1"))).toBeCloseTo(center, 1);
      const texts = Array.from(doc.querySelectorAll("text")).filter((t) => t.getAttribute("fill") === machineColor);
      expect(texts.map((t) => t.textContent)).toContain(machineLabels[i]);
    });

    solid.forEach((line) => {
      expect(chipColors).toContain(line.getAttribute("stroke"));
    });

    // Same end points the page draws, scaled to this size.
    const chipArrows = ["X", "Y", "Z"].map((label) => {
      const texts = Array.from(doc.querySelectorAll("text")).filter(
        (t) => t.textContent === label && chipColors.includes(t.getAttribute("fill") ?? ""),
      );
      return texts;
    });
    expect(chipArrows.every((texts) => texts.length === 1)).toBe(true);

    solid.forEach((line) => {
      const x2 = Number(line.getAttribute("x2"));
      const y2 = Number(line.getAttribute("y2"));
      // Every solid line's endpoint is within the view's own radius once scaled.
      const dist = Math.hypot(x2 - center, y2 - center);
      expect(dist).toBeLessThanOrEqual(scale * 1.5 + 1);
    });
  });

  it("keeps type at least 10 pt", () => {
    const svg = orientationSvg(dataFor(realAxesMapResult()), theme, SIZE)!;
    const doc = parse(svg);
    const texts = Array.from(doc.querySelectorAll("text"));
    expect(texts.length).toBeGreaterThan(0);
    for (const text of texts) {
      expect(Number(text.getAttribute("font-size"))).toBeGreaterThanOrEqual(10);
    }
  });

  it("scales the chip arrows' end points exactly from the page's own geometry", () => {
    const data = dataFor(realAxesMapResult());
    const svg = orientationSvg(data, theme, SIZE)!;
    const doc = parse(svg);
    const scale = SIZE / SPAN;
    const center = SIZE / 2;

    // Re-derive the page's own arrow geometry the same way AxesMapPlot does, from the rotation.
    const rotation = data.result.rotation!;
    const chipColors = chipAxisColors(theme);
    const scaled = (v: number[], s: number) => {
      const [x, y, z] = v.map((c) => c * s);
      return [(x + y) / Math.SQRT2, (x - y - 2 * z) / Math.sqrt(6)];
    };
    const expectedEnds = [0, 1, 2].map((i) => scaled([rotation[0][i], rotation[1][i], rotation[2][i]], 0.9));

    const solidLines = Array.from(doc.querySelectorAll("line")).filter(
      (line) => !line.getAttribute("stroke-dasharray"),
    );
    expect(solidLines.length).toBe(3);
    const byColor = chipColors.map((color) => solidLines.find((line) => line.getAttribute("stroke") === color)!);
    byColor.forEach((line, i) => {
      expect(Number(line.getAttribute("x2"))).toBeCloseTo(center + expectedEnds[i][0] * scale, 1);
      expect(Number(line.getAttribute("y2"))).toBeCloseTo(center + expectedEnds[i][1] * scale, 1);
    });
  });
});
