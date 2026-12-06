import { describe, expect, it } from "vitest";

import { analysis, recommendation, twoAxisMeta } from "@/test/fixtures";
import { BUILD_VERSION } from "@/lib/version";
import { formatTime } from "@/lib/format";
import { fakeSnippet } from "@/test/selection";
import { baselineForAxes } from "@/pages/session/fit";
import { pairSnippet } from "@/pages/session/pairSnippet";
import { UNAVAILABLE_TEXT } from "@/pages/session/RecommendationPanel";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { buildReport, fitChanges, type ReportInput } from "./reportData";

const meta = twoAxisMeta();

function metaWithPrinter(over: Partial<NonNullable<SessionMeta["printer"]>> = {}): SessionMeta {
  return {
    ...meta,
    printer: {
      name: "Voron",
      klipper_version: null,
      mcu_firmware: [],
      square_corner_velocity: 5,
      damping_ratio_x: null,
      damping_ratio_y: null,
      ...over,
    },
  };
}

function axisSelectionOf(
  axis: Axis,
  chip: string | null,
  rec: Recommendation,
  contributors: string[] = [],
): AxisSelection {
  return {
    axis,
    chip,
    pick: { name: rec.best.name, freq: rec.best.freq },
    contributors,
    snippet: fakeSnippet(rec, axis),
    unavailable: null,
  };
}

function selectionOf(axes: AxisSelection[], over: Partial<Selection> = {}): Selection {
  return { profile: "balanced", choice: "combined", best_y: null, axes, ...over };
}

function inputOf(over: Partial<ReportInput> = {}): ReportInput {
  const rec = recommendation();
  const a: Analysis = analysis();
  return {
    meta,
    params: baselineForAxes(meta, ["X", "Y"]).params,
    overrides: [],
    axes: [
      { axis: "X", analysis: a },
      { axis: "Y", analysis: a },
    ],
    selection: selectionOf([axisSelectionOf("X", "a", rec), axisSelectionOf("Y", "a", rec)]),
    saved: null,
    exportedAt: new Date("2026-12-05T12:00:00Z"),
    ...over,
  };
}

describe("fitChanges", () => {
  it("returns nothing when the params match the baseline and there are no overrides", () => {
    const baseline = baselineForAxes(meta, ["X", "Y"]).params;
    expect(fitChanges(meta, ["X", "Y"], baseline, [])).toEqual([]);
  });

  it("names a changed max smoothing, with auto on the unset side", () => {
    const baseline = baselineForAxes(meta, ["X", "Y"]).params;
    expect(fitChanges(meta, ["X", "Y"], { ...baseline, max_smoothing: 0.2 }, [])).toEqual([
      { label: "Max smoothing", value: "auto -> 0.2 mm" },
    ]);
  });

  it("names a changed square corner velocity against what the printer recorded", () => {
    const withPrinter = metaWithPrinter({ square_corner_velocity: 5 });
    const baseline = baselineForAxes(withPrinter, ["X", "Y"]).params;
    expect(fitChanges(withPrinter, ["X", "Y"], { ...baseline, scv: 8 }, [])).toEqual([
      { label: "Square corner velocity", value: "5 mm/s -> 8 mm/s" },
    ]);
  });

  it("names a changed max vibrations as a percentage", () => {
    const baseline = baselineForAxes(meta, ["X", "Y"]).params;
    const changes = fitChanges(meta, ["X", "Y"], { ...baseline, max_vibrations: 0.05 }, []);
    expect(changes).toHaveLength(1);
    expect(changes[0].value.endsWith("-> 5%")).toBe(true);
  });

  it("names every override", () => {
    const baseline = baselineForAxes(meta, ["X", "Y"]).params;
    expect(fitChanges(meta, ["X", "Y"], baseline, ["adxl@0"])).toEqual([{ label: "Override", value: "adxl@0" }]);
  });
});

describe("buildReport", () => {
  it("builds a chip pick's chart and rows", () => {
    const rec = recommendation();
    const a = analysis();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", "a", rec)]),
      }),
    );
    expect(report.axes).toHaveLength(1);
    const [axis] = report.axes;
    expect(axis.chart.kind).toBe("chip");
    if (axis.chart.kind !== "chip") throw new Error("expected a chip chart");
    expect(axis.chart.chip.chip).toBe("a");
    const picked = axis.rows.filter((r) => r.picked);
    expect(picked).toHaveLength(1);
    expect(picked[0].name).toBe(rec.best.name);
    expect(picked[0].freq).toBe(`${rec.best.freq.toFixed(1)} Hz`);
  });

  it("builds a Combined pick's chart and rows from the worst case", () => {
    const rec = recommendation();
    const a = analysis();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", null, rec, ["a", "b"])]),
      }),
    );
    const [axis] = report.axes;
    expect(axis.chart.kind).toBe("summed");
    expect(axis.title).toBe("Axis X, all chips (a, b)");
    expect(report.source).toBe("Combined");
    expect(axis.rows.map((r) => r.name)).toEqual(a.worst_case?.all.map((c) => c.name));
  });

  it("shows the no-recommendation text for an unavailable axis but keeps the first chip's chart", () => {
    const rec = recommendation();
    const a: Analysis = {
      ...analysis(),
      per_chip: [
        { chip: "a", health: "Ok", datasets: [], windows: [], peaks: [], recommendation: null },
        { chip: "b", health: "Ok", datasets: [], windows: [], peaks: [], recommendation: rec },
      ],
    };
    const report = buildReport(
      inputOf({
        axes: [
          { axis: "X", analysis: analysis() },
          { axis: "Y", analysis: a },
        ],
        selection: selectionOf([
          axisSelectionOf("X", "a", rec),
          { axis: "Y", chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_recommendation" },
        ]),
      }),
    );
    expect(report.picks[1].value).toBe(UNAVAILABLE_TEXT.no_recommendation);
    const y = report.axes.find((ax) => ax.axis === "Y");
    expect(y?.chart.kind).toBe("chip");
    if (y?.chart.kind !== "chip") throw new Error("expected a chip chart");
    expect(y.chart.chip.chip).toBe("a");
    expect(y.rows).toEqual([]);
    expect(y.note).toBe(UNAVAILABLE_TEXT.no_recommendation);
  });

  it("agrees with the pick's reason when the axis has no such chip, not the generic no-recommendation text", () => {
    const a: Analysis = {
      ...analysis(),
      per_chip: [{ chip: "a", health: "Ok", datasets: [], windows: [], peaks: [], recommendation: null }],
    };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([
          { axis: "X", chip: "gone", pick: null, contributors: [], snippet: null, unavailable: "no_such_chip" },
        ]),
      }),
    );
    const [axis] = report.axes;
    expect(report.picks[0].value).toBe(UNAVAILABLE_TEXT.no_such_chip);
    expect(axis.note).toBe(report.picks[0].value);
    expect(axis.note).toBe(UNAVAILABLE_TEXT.no_such_chip);
  });

  it("gives a single-axis input one axis and one pick", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", "a", rec)]),
      }),
    );
    expect(report.axes).toHaveLength(1);
    expect(report.picks).toHaveLength(1);
  });

  it("shows the saved result's title and header fields", () => {
    const report = buildReport(
      inputOf({ saved: { id: "r1", label: "after belts", createdAt: "2026-11-10T12:00:00Z", daemonVersion: "0.9.0" } }),
    );
    expect(report.title).toBe("after belts");
    expect(report.header).toContainEqual({ label: "Session", value: meta.name ?? meta.id });
    expect(report.header).toContainEqual({ label: "Saved", value: formatTime("2026-11-10T12:00:00Z") });
    expect(report.header).toContainEqual({ label: "Saved with", value: "0.9.0" });
  });

  it("titles a saved result without a label by its id, and names the result in the header", () => {
    const report = buildReport(
      inputOf({ saved: { id: "r1", label: null, createdAt: "2026-11-10T12:00:00Z", daemonVersion: "0.9.0" } }),
    );
    expect(report.title).toBe("r1");
    expect(report.stem).toBe("r1");
    expect(report.header).toContainEqual({ label: "Result", value: "r1" });
  });

  it("falls back to the session name or id when there is no saved result", () => {
    const report = buildReport(inputOf({ saved: null }));
    expect(report.title).toBe(meta.name ?? meta.id);
  });

  it("builds the config from both axes' snippets, with one [input_shaper] line", () => {
    const rec = recommendation();
    const input = inputOf({
      selection: selectionOf([axisSelectionOf("X", "a", rec), axisSelectionOf("Y", "a", rec)]),
    });
    const report = buildReport(input);
    const x = input.selection.axes.find((a) => a.axis === "X")?.snippet ?? null;
    const y = input.selection.axes.find((a) => a.axis === "Y")?.snippet ?? null;
    expect(report.config).toBe(pairSnippet(x, y));
    expect(report.config.match(/\[input_shaper\]/g)).toHaveLength(1);
  });

  it("builds the config from one axis's snippet when the input has only one", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", "a", rec)]),
      }),
    );
    expect(report.config).toBe(fakeSnippet(rec, "X"));
  });

  it("places unfitted shapers after the fitted rows with their columns dashed", () => {
    const rec = recommendation();
    const withUnfitted: Recommendation = { ...rec, unfitted: [{ name: "ei", max_damping: 0.15 }] };
    const a: Analysis = {
      ...analysis(),
      per_chip: [{ chip: "a", health: "Ok", datasets: [], windows: [], peaks: [], recommendation: withUnfitted }],
      worst_case: withUnfitted,
    };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", "a", withUnfitted)]),
      }),
    );
    const [axis] = report.axes;
    const last = axis.rows[axis.rows.length - 1];
    expect(last).toEqual({
      name: "ei",
      freq: "-",
      vibrations: "-",
      smoothing: "-",
      maxAccel: "-",
      picked: false,
      unfitted: true,
    });
    expect(axis.rows.filter((r) => r.unfitted)).toHaveLength(1);
    expect(axis.rows[0].unfitted).toBe(false);
  });

  it("shows Best Y's chip in the source text when one was chosen", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        selection: selectionOf([axisSelectionOf("X", "a", rec), axisSelectionOf("Y", "a", rec)], {
          choice: "best_y",
          best_y: "a",
        }),
      }),
    );
    expect(report.source).toBe("Best Y (a)");
  });

  it("names the build and export time in the footer", () => {
    const report = buildReport(inputOf());
    expect(report.footer).toBe(`Wobblescope ${BUILD_VERSION}, exported ${formatTime("2026-12-05T12:00:00Z")}`);
  });

  it("shares one maxFreq across axes, the larger of the two analyses'", () => {
    const rec = recommendation();
    const shortAnalysis: Analysis = {
      ...analysis(),
      worst_case: { ...rec, settings: { ...rec.settings, max_freq: 220 } },
    };
    const longAnalysis: Analysis = {
      ...analysis(),
      worst_case: { ...rec, settings: { ...rec.settings, max_freq: 400 } },
    };
    const report = buildReport(
      inputOf({
        axes: [
          { axis: "X", analysis: shortAnalysis },
          { axis: "Y", analysis: longAnalysis },
        ],
        selection: selectionOf([axisSelectionOf("X", "a", rec), axisSelectionOf("Y", "a", rec)]),
      }),
    );
    expect(report.axes.map((a) => a.maxFreq)).toEqual([400, 400]);
  });

  it("omits an axis whose analysis has no chips and no summed chart", () => {
    const rec = recommendation();
    const empty: Analysis = { ...analysis(), per_chip: [], summed: null };
    const report = buildReport(
      inputOf({
        axes: [
          { axis: "X", analysis: empty },
          { axis: "Y", analysis: analysis() },
        ],
        selection: selectionOf([axisSelectionOf("X", "a", rec), axisSelectionOf("Y", "a", rec)]),
      }),
    );
    expect(report.axes.map((a) => a.axis)).toEqual(["Y"]);
  });

  it("falls back to the no-recommendation text when the pick has no matching row", () => {
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([
          {
            axis: "X",
            chip: "a",
            pick: { name: "gone", freq: 999 },
            contributors: [],
            snippet: null,
            unavailable: null,
          },
        ]),
      }),
    );
    expect(report.picks[0].value).toBe(UNAVAILABLE_TEXT.no_recommendation);
  });

  it("shows the first chip's chart for a Combined pick whose analysis has no summed data", () => {
    const rec = recommendation();
    const a: Analysis = { ...analysis(), summed: null };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", null, rec, ["a", "b"])]),
      }),
    );
    const [axis] = report.axes;
    expect(axis.chart.kind).toBe("chip");
    if (axis.chart.kind !== "chip") throw new Error("expected a chip chart");
    expect(axis.chart.chip.chip).toBe(a.per_chip[0].chip);
    expect(axis.rows.map((r) => r.name)).toEqual(a.worst_case?.all.map((c) => c.name));
  });
});
