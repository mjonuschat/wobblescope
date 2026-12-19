import { describe, expect, it } from "vitest";

import { formatHz } from "@/lib/format";
import { chipAxisColors } from "@/pages/stream/colors";
import { DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";
import { analysis, candidate, recommendation } from "@/test/fixtures";

import { palette } from "./common";
import { LEGEND_WIDTH_FOR_BUTTONS } from "./common";
import { liveSpectrumOption, pointLabel, psdOption, summedOption } from "./options";

type Series = {
  name: string;
  yAxisIndex?: number;
  markLine?: { data: { xAxis?: number; yAxis?: number }[] };
  markArea?: { data: { yAxis: number }[][] };
  markPoint?: {
    data: {
      label: {
        formatter: string;
        color: string;
        fontWeight: string;
        fontSize: number;
        align: string;
        offset: [number, number];
        rich: Record<string, { backgroundColor?: string; color: string; width?: number; align?: string }>;
      };
    }[];
  };
};

const series = (o: unknown) => (o as { series: Series[] }).series;

describe("psdOption", () => {
  const chip = analysis().per_chip[0];
  const rec = recommendation(candidate("mzv", 48.2));
  const option = psdOption({
    chip,
    recommendation: rec,
    maxFreq: 200,
  });

  it("draws one total series per probe point and keeps X, Y and Z hidden in the legend", () => {
    const left = series(option).filter((s) => s.yAxisIndex === undefined);
    expect(left.map((s) => s.name)).toEqual(["Total", "X", "Y", "Z"]);
    const selected = (option as { legend: { selected: Record<string, boolean> }[] }).legend[0].selected;
    expect(Object.keys(selected).sort()).toEqual(["X", "Y", "Z"]);
    expect(Object.values(selected).every((v) => v === false)).toBe(true);
  });

  it("puts the measured curves, the shapers and the shaped lines in a legend row of their own each", () => {
    const legends = (option as { legend: { data: string[] }[] }).legend;
    expect(legends).toHaveLength(3);
    expect(legends[0].data).toEqual(["Total", "X", "Y", "Z"]);
    expect(legends[1].data).toEqual(rec.all.map((c) => c.name));
    expect(legends[2].data).toEqual(rec.all.map((c) => `With ${c.name} applied`));
  });

  it("keeps every legend row clear of the buttons in the chart's top right corner", () => {
    const legends = (option as { legend: { width?: string }[] }).legend;
    for (const legend of legends) expect(legend.width).toBe(LEGEND_WIDTH_FOR_BUTTONS);
  });

  it("has only the measured legend without a recommendation", () => {
    const bare = psdOption({ chip, recommendation: null, maxFreq: 200 });
    expect((bare as { legend: unknown[] }).legend).toHaveLength(1);
  });

  it("names each shaper curve by the shaper alone", () => {
    const names = series(option)
      .filter((s) => s.yAxisIndex === 1)
      .map((s) => s.name);
    expect(names).toEqual(rec.all.map((c) => c.name));
  });

  it("draws one right-axis series per fitted shaper and marks the recommended frequency", () => {
    expect(series(option).filter((s) => s.yAxisIndex === 1)).toHaveLength(rec.all.length);
    const marked = series(option).flatMap((s) => s.markLine?.data ?? []);
    expect(marked.map((m) => m.xAxis)).toEqual([48.2]);
    expect(marked.some((m) => m.yAxis !== undefined)).toBe(false);
  });

  it("puts the recommended shaper's label below the frequency axis, clear of a peak marker", () => {
    const marked = series(option).flatMap((s) => s.markLine?.data ?? []);
    const label = (marked.find((m) => m.xAxis === 48.2) as { label?: { position?: string; offset?: number[] } }).label;
    expect(label?.position).toBe("start");
    expect(label?.offset?.[1]).toBeGreaterThan(0);
  });

  it("ends the frequency axis at the fit settings\u2019 maximum", () => {
    expect((option as { xAxis: { max: number } }).xAxis.max).toBe(200);
  });

  it("has no marker and no response curves without a recommendation", () => {
    const bare = psdOption({
      chip,
      recommendation: null,
      maxFreq: 200,
    });
    expect(series(bare).some((s) => s.markLine || s.yAxisIndex === 1)).toBe(false);
  });

  it("plots the curves exactly as core returned them", () => {
    const total = series(option)[0] as unknown as { data: number[][] };
    expect(total.data).toEqual([
      [5, 3],
      [5.2, 4],
      [5.4, 5],
    ]);
  });
});

describe("psdOption with several test points", () => {
  it("numbers the curves by point, from 1, and uses no coordinates", () => {
    const one = analysis().per_chip[0];
    const chip = { ...one, datasets: [one.datasets[0], [1, one.datasets[0][1]] as (typeof one.datasets)[number]] };
    const names = series(psdOption({ chip, recommendation: null, maxFreq: 200 }))
      .filter((s) => s.yAxisIndex === undefined)
      .map((s) => s.name);
    expect(names).toContain("Point 1 Total");
    expect(names).toContain("Point 2 Total");
    expect(names).toContain("Point 2 Z");
    expect(names.some((n) => n.includes("("))).toBe(false);
  });
});

describe("psdOption shaper curves", () => {
  it("plots each shaper on the recommendation grid, up to its own last value", () => {
    const short = candidate("zv", 55, { vals: [0.9, 0.5] });
    const rec = { ...recommendation(), all: [short, candidate("mzv", 48.2)] };
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    const curves = series(option).filter((s) => s.yAxisIndex === 1) as unknown as { data: number[][] }[];
    expect(curves[0].data).toEqual([
      [5, 0.9],
      [5.2, 0.5],
    ]);
    expect(curves[1].data).toEqual([
      [5, 0.9],
      [5.2, 0.5],
      [5.4, 0.1],
    ]);
  });

  it("draws the recommended shaper's remaining spectrum on the left axis", () => {
    const one = analysis().per_chip[0];
    const spectrum = { ...one.datasets[0][1], freq_bins: [4, 6, 8], psd_sum: [2, 6, 10] };
    const chip = { ...one, datasets: [[0, spectrum]] as typeof one.datasets };
    const best = candidate("mzv", 48.2, { vals: [1, 0.5, 0.25] });
    const rec = { ...recommendation(best), freq_bins: [4, 5, 6], all: [candidate("zv", 55), best] };
    const option = psdOption({ chip, recommendation: rec, maxFreq: 200 });
    const shaped = series(option).filter((s) => s.name === "With mzv applied") as unknown as {
      data: number[][];
      yAxisIndex?: number;
    }[];
    expect(shaped).toHaveLength(1);
    expect(shaped[0].yAxisIndex).toBe(0);
    // 5 Hz lies between the measured bins: the Total of 4 there is the mean of 2 and 6.
    expect(shaped[0].data).toEqual([
      [4, 2],
      [5, 2],
      [6, 1.5],
    ]);
  });

  it("draws no shaped lines when the chip has more than one dataset", () => {
    const one = analysis().per_chip[0];
    const chip = {
      ...one,
      datasets: [one.datasets[0], [1, one.datasets[0][1]] as (typeof one.datasets)[number]],
    };
    const option = psdOption({
      chip,
      recommendation: recommendation(candidate("mzv", 48.2)),
      maxFreq: 200,
    });
    expect(series(option).filter((s) => s.name.startsWith("With "))).toEqual([]);
    expect((option as { legend: unknown[] }).legend).toHaveLength(2);
  });

  it("draws one shaped line per fitted shaper", () => {
    const rec = recommendation(candidate("mzv", 48.2));
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    expect(
      series(option)
        .filter((s) => s.name.startsWith("With "))
        .map((s) => s.name),
    ).toEqual(rec.all.map((c) => `With ${c.name} applied`));
  });

  it("shows only the recommended shaper's line at first, in a third legend row", () => {
    const rec = recommendation(candidate("mzv", 48.2));
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    const legends = (
      option as {
        legend: { data: string[]; selected?: Record<string, boolean>; formatter?: (name: string) => string }[];
      }
    ).legend;
    expect(legends).toHaveLength(3);
    expect(legends[2].data).toEqual(["With zv applied", "With mzv applied"]);
    expect(legends[2].selected).toEqual({ "With zv applied": false });
    const formatter = legends[2].formatter as (name: string) => string;
    expect(formatter("With mzv applied")).toBe("mzv");
    expect(formatter("Total")).toBe("Total");
  });

  it("draws each shaped line solid in its shaper's colour", () => {
    const rec = recommendation(candidate("mzv", 48.2));
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    const all = series(option);
    const shaped = all.find((s) => s.name === "With mzv applied") as unknown as {
      lineStyle: { color: string; type?: string };
    };
    const colors = palette(DEFAULT_CHART_THEME);
    const dashedAt = all.findIndex((s) => s.name === "mzv");
    expect(shaped.lineStyle.type).toBeUndefined();
    expect(shaped.lineStyle.color).toBe(colors[dashedAt % colors.length]);
  });

  it("hides the shaped lines from the tooltip and colours marker and icon with the line", () => {
    const rec = recommendation(candidate("mzv", 48.2));
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    const shaped = series(option).filter((s) => s.name.startsWith("With ")) as unknown as {
      tooltip: { show: boolean };
      color: string;
      itemStyle: { color: string };
      lineStyle: { color: string };
    }[];
    expect(shaped.length).toBeGreaterThan(0);
    for (const line of shaped) {
      expect(line.tooltip.show).toBe(false);
      expect(line.color).toBe(line.lineStyle.color);
      expect(line.itemStyle.color).toBe(line.lineStyle.color);
    }
  });

  it("shows each shaper's remaining vibration as a percentage in the tooltip", () => {
    const rec = recommendation(candidate("mzv", 48.2));
    const option = psdOption({
      chip: analysis().per_chip[0],
      recommendation: rec,
      maxFreq: 200,
    });
    const curves = series(option).filter((s) => s.yAxisIndex === 1);
    expect(curves.length).toBeGreaterThan(0);
    const formatter = (option as unknown as { tooltip: { formatter: (p: unknown) => string } }).tooltip.formatter;
    const lines = formatter([
      { seriesName: rec.all[0].name, marker: "", value: [48.2, 0.3897912564667283] },
      { seriesName: "Sum", marker: "", value: [48.2, 26069.403862649157] },
    ]).split("<br/>");
    expect(lines).toEqual(["48.2 Hz", `${rec.all[0].name}: 39%`, "Sum: 26.1k"]);
  });
});

describe("pointLabel", () => {
  it("names a point by its position, or by its number when the position is unknown", () => {
    const points = [{ position: null }, { position: [100, 100, 20] as [number, number, number] }];
    expect(pointLabel(0, points)).toBe("point 0");
    expect(pointLabel(1, points)).toBe("(100, 100, 20)");
    expect(pointLabel(2, points)).toBe("point 2");
  });
});

describe("summedOption", () => {
  const option = summedOption(analysis().summed!, 200);

  it("writes a reading in the tooltip with an SI suffix", () => {
    const { formatter } = (option as { tooltip: { formatter: (items: unknown) => string } }).tooltip;
    expect(formatter([{ seriesName: "Total", marker: "", value: [50, 1341.6751077824945] }])).toBe(
      "50 Hz<br/>Total: 1.34k",
    );
  });

  it("writes the axis labels with an SI suffix", () => {
    const { formatter } = (option as { yAxis: { axisLabel: { formatter: (v: number) => string } } }).yAxis.axisLabel;
    expect(formatter(2_000_000)).toBe("2M");
    expect(formatter(1500)).toBe("1.5k");
  });

  it("has no heading of its own and a plain axis name", () => {
    expect((option as { title?: unknown }).title).toBeUndefined();
    expect((option as { yAxis: { name: string } }).yAxis.name).toBe("Vibration strength");
  });

  it("draws the total and the three directions, with the directions hidden in the legend", () => {
    expect(series(option).map((s) => s.name)).toEqual(["Total", "X", "Y", "Z"]);
    const legend = (option as { legend: { selected: Record<string, boolean> } }).legend;
    expect(legend.selected).toEqual({ X: false, Y: false, Z: false });
  });

  it("plots each direction from its own summed curve", () => {
    const x = series(option)[1] as unknown as { data: number[][] };
    expect(x.data).toEqual([
      [5, 2],
      [5.2, 3],
      [5.4, 4],
    ]);
  });
});

describe("liveSpectrumOption", () => {
  const spectrum = {
    freq_bins: [0, 10, 20],
    psd_x: [1, 2, 3],
    psd_y: [1, 2, 3],
    psd_z: [1, 2, 3],
    psd_sum: [3, 6, 9],
  };
  const peaks = [{ freq: 10, level: 6 }];
  const option = liveSpectrumOption({
    chips: [
      { chip: "a", spectrum, peaks, peakHold: [3, 7, 9], axes: ["x", "sum"] },
      { chip: "b", spectrum, peaks: [], peakHold: [3, 6, 9], axes: ["z"] },
    ],
    maxHz: 200,
  });
  type Live = {
    name: string;
    color: string;
    lineStyle: { color: string; opacity?: number; type: string };
    markPoint?: { data: { coord: number[]; label: { formatter: string } }[] };
  };
  const live = (option as { series: Live[] }).series;
  const byName = (name: string) => live.find((s) => s.name === name)!;

  it("writes a reading in the tooltip with an SI suffix", () => {
    const { formatter } = (option as { tooltip: { formatter: (items: unknown) => string } }).tooltip;
    expect(formatter([{ seriesName: "Total", marker: "", value: [50, 1341.6751077824945] }])).toBe(
      "50 Hz<br/>Total: 1.34k",
    );
  });

  it("writes the axis labels with an SI suffix", () => {
    const { formatter } = (option as { yAxis: { axisLabel: { formatter: (v: number) => string } } }).yAxis.axisLabel;
    expect(formatter(2_000_000)).toBe("2M");
    expect(formatter(1500)).toBe("1.5k");
  });

  it("does not animate, since it is rebuilt several times a second", () => {
    expect((option as { animation?: boolean }).animation).toBe(false);
  });

  it("draws a line per chip and axis plus a peak-hold line per chip", () => {
    expect(live.map((s) => s.name)).toEqual(["a X", "a Total", "a Peak Hold", "b Z", "b Peak Hold"]);
  });

  const [xColor, yColor, zColor] = chipAxisColors(DEFAULT_CHART_THEME);
  const total = DEFAULT_CHART_THEME.neutral[0];

  it("colours a spectrum line by its axis and the total in a neutral, whatever the chip", () => {
    expect(byName("a X").lineStyle.color).toBe(xColor);
    expect(byName("b Z").lineStyle.color).toBe(zColor);
    expect(byName("a Total").lineStyle.color).toBe(total);
    expect(byName("a X").color).toBe(xColor);
    const y = liveSpectrumOption({
      chips: [{ chip: "c", spectrum, peaks: [], peakHold: [], axes: ["y"] }],
      maxHz: 200,
    });
    expect((y as { series: Live[] }).series[0].lineStyle.color).toBe(yColor);
  });

  it("tells chips apart by line style: solid, then dashed, then dotted", () => {
    const three = liveSpectrumOption({
      chips: ["a", "b", "c"].map((chip) => ({ chip, spectrum, peaks: [], peakHold: [], axes: ["x" as const] })),
      maxHz: 200,
    });
    const types = (three as { series: Live[] }).series
      .filter((s) => s.name.endsWith(" X"))
      .map((s) => s.lineStyle.type);
    expect(types).toEqual(["solid", "dashed", "dotted"]);
    expect(byName("a Total").lineStyle.type).toBe("solid");
    expect(byName("b Z").lineStyle.type).toBe("dashed");
  });

  it("keeps a chip's style by colorIndex when given, not by position", () => {
    const picked = liveSpectrumOption({
      chips: [{ chip: "b", colorIndex: 1, spectrum, peaks: [], peakHold: [], axes: ["sum"] }],
      maxHz: 200,
    });
    expect((picked as { series: Live[] }).series[0].lineStyle.type).toBe("dashed");
  });

  it("draws a chip's peak-hold line in the neutral with the chip's line style", () => {
    expect(byName("a Peak Hold").lineStyle.color).toBe(total);
    expect(byName("b Peak Hold").lineStyle.type).toBe("dashed");
  });

  it("draws the peak-hold lines faintly and the spectra solidly", () => {
    expect(byName("a Peak Hold").lineStyle.opacity).toBe(0.3);
    expect(byName("b Peak Hold").lineStyle.opacity).toBe(0.3);
    expect(byName("a X").lineStyle.opacity).toBeUndefined();
  });

  it("marks peaks on the first line of a chip only, labelled with Hz and level", () => {
    const [point] = byName("a X").markPoint!.data;
    expect(point.coord).toEqual([10, 6]);
    expect(point.label.formatter).toBe("10.0 Hz\n6.0e+0");
    expect(byName("a Total").markPoint).toBeUndefined();
    expect(byName("a Peak Hold").markPoint).toBeUndefined();
    expect(byName("b Z").markPoint?.data).toEqual([]);
  });

  it("uses an axis tooltip and the requested frequency limit", () => {
    expect((option as { tooltip: { trigger: string } }).tooltip.trigger).toBe("axis");
    expect((option as { xAxis: { max: number } }).xAxis.max).toBe(200);
  });
});

describe("the frequency of interest on the live spectrum", () => {
  const spectrum = {
    freq_bins: [0, 10, 20],
    psd_x: [1, 2, 3],
    psd_y: [1, 2, 3],
    psd_z: [1, 2, 3],
    psd_sum: [3, 6, 9],
  };
  const chips = [{ chip: "a", spectrum, peaks: [], peakHold: [3, 6, 9], axes: ["sum" as const] }];

  it("marks it with a vertical line on the first series", () => {
    const option = liveSpectrumOption({ chips, maxHz: 200, frequencyOfInterest: 52 });
    const first = series(option)[0] as unknown as { markLine?: { data: { xAxis: number }[] } };
    expect(first.markLine?.data[0].xAxis).toBe(52);
  });

  it("has no marker without one", () => {
    const first = series(liveSpectrumOption({ chips, maxHz: 200 }))[0] as unknown as { markLine?: unknown };
    expect(first.markLine).toBeUndefined();
  });
});

describe("psdOption peaks, thresholds and scale", () => {
  const one = analysis().per_chip[0];
  const found = {
    peaks: [
      { freq: 5.2, level: 4, above_effect: false },
      { freq: 5.4, level: 5, above_effect: true },
    ],
    detect_threshold: 1,
    effect_threshold: 3,
  };
  /** The label starts at the peak, so it moves left by half the number badge (its width and padding). */
  const HALF_BADGE = -14;
  const withPeaks = { ...one, peaks: [[0, found]] as typeof one.peaks };
  const totals = (o: unknown) => series(o).filter((s) => s.name.endsWith("Total"));

  it("marks each peak on its dataset's total series with its number and its frequency", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    expect(total.markPoint?.data.map((d) => d.label.formatter)).toEqual([
      `{index|1} {value|${formatHz(5.2)} Hz}`,
      `{index|2} {value|${formatHz(5.4)} Hz}`,
    ]);
  });

  it("lifts the label of a peak that sits close to an earlier one, so labels do not overlap", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    expect(total.markPoint?.data.map((d) => d.label.offset)).toEqual([
      [HALF_BADGE, 0],
      [HALF_BADGE, -16],
    ]);
  });

  it("centres the number badge on the peak, with the frequency running to its right", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    for (const { label } of total.markPoint?.data ?? []) {
      expect(label.align).toBe("left");
      expect(label.rich.index.align).toBe("center");
      expect(label.rich.index.width).toBe(18);
      expect(label.offset[0]).toBe(HALF_BADGE);
    }
  });

  it("alternates the tiers along a run of close peaks and leaves distant peaks level", () => {
    const peak = (freq: number) => ({ freq, level: 4, above_effect: false });
    const run = { ...found, peaks: [20, 30, 40, 150].map(peak) };
    const chip = { ...one, peaks: [[0, run]] as typeof one.peaks };
    const [total] = totals(psdOption({ chip, recommendation: null, maxFreq: 200 }));
    expect(total.markPoint?.data.map((d) => d.label.offset[1])).toEqual([0, -16, 0, 0]);
  });

  it("draws the peak labels at 13 px", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    expect(total.markPoint?.data.map((d) => d.label.fontSize)).toEqual([13, 13]);
  });

  it("sets the number apart from the frequency as a badge", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    const [below, above] = total.markPoint?.data.map((d) => d.label) ?? [];
    for (const label of [below, above]) {
      expect(label.rich.index.backgroundColor).toBeTruthy();
      expect(label.rich.value.backgroundColor).toBeUndefined();
    }
    expect(above.rich.index.backgroundColor).not.toBe(below.rich.index.backgroundColor);
  });

  it("draws a peak above the effect threshold in bold and in a colour of its own", () => {
    const [total] = totals(psdOption({ chip: withPeaks, recommendation: null, maxFreq: 200 }));
    const [below, above] = total.markPoint?.data.map((d) => d.label) ?? [];
    expect(above.fontWeight).toBe("bold");
    expect(below.fontWeight).toBe("normal");
    expect(above.color).not.toBe(below.color);
  });

  it("draws both threshold lines and the relax and warning bands on the first dataset only", () => {
    const second = [1, one.datasets[0][1]] as (typeof one.datasets)[number];
    const chip = {
      ...one,
      datasets: [one.datasets[0], second],
      peaks: [
        [0, found],
        [1, found],
      ] as typeof one.peaks,
    };
    const [first, other] = totals(psdOption({ chip, recommendation: null, maxFreq: 200 }));
    expect(first.markLine?.data.map((m) => m.yAxis)).toEqual([1, 3]);
    expect(first.markArea?.data.map(([from, to]) => [from.yAxis, to.yAxis])).toEqual([
      [0, 1],
      [1, 3],
    ]);
    expect(other.markLine).toBeUndefined();
    expect(other.markArea).toBeUndefined();
    expect(other.markPoint?.data).toHaveLength(2);
  });

  it("keeps the recommended frequency line next to the threshold lines", () => {
    const o = psdOption({ chip: withPeaks, recommendation: recommendation(candidate("mzv", 48.2)), maxFreq: 200 });
    const lines = totals(o)[0].markLine?.data ?? [];
    expect(lines.map((m) => m.yAxis ?? m.xAxis)).toEqual([1, 3, 48.2]);
  });

  const leftAxis = (o: unknown) =>
    (o as { yAxis: { min: number; max: number; axisLabel: { formatter: (v: number) => string } }[] }).yAxis[0];

  it("writes a measured reading in the tooltip with an SI suffix", () => {
    expect(
      (
        psdOption({ chip: one, recommendation: null, maxFreq: 200 }) as unknown as {
          tooltip: { formatter: (items: unknown) => string };
        }
      ).tooltip.formatter([{ seriesName: "Total", marker: "", value: [50, 1341.6751077824945] }]),
    ).toBe("50 Hz<br/>Total: 1.34k");
  });

  it("writes the left axis labels with an SI suffix and three significant digits", () => {
    const { formatter } = leftAxis(psdOption({ chip: one, recommendation: null, maxFreq: 200 })).axisLabel;
    expect(formatter(1341.6751077824945)).toBe("1.34k");
    expect(formatter(2_500_000)).toBe("2.5M");
    expect(formatter(300)).toBe("300");
    expect(formatter(0.0123456)).toBe("0.0123");
    expect(formatter(0)).toBe("0");
  });

  it("sets the left axis to 0 and the given maximum", () => {
    const axis = leftAxis(psdOption({ chip: one, recommendation: null, maxFreq: 200, maxScale: 10 }));
    expect([axis.min, axis.max]).toEqual([0, 10]);
  });

  it("without a maximum, ends the left axis at 1.05 times the largest total up to maxFreq", () => {
    for (const maxScale of [undefined, null, 0]) {
      const axis = leftAxis(psdOption({ chip: one, recommendation: null, maxFreq: 200, maxScale }));
      expect(axis.min).toBe(0);
      expect(axis.max).toBeCloseTo(5.25, 10);
    }
    const cut = leftAxis(psdOption({ chip: one, recommendation: null, maxFreq: 5.2 }));
    expect(cut.max).toBeCloseTo(4.2, 10);
  });
});
