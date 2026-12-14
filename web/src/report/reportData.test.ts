import { describe, expect, it } from "vitest";

import { analysis, candidate, recommendation, settings, twoAxisMeta } from "@/test/fixtures";
import { formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import { UNAVAILABLE_TEXT } from "@/pages/session/RecommendationPanel";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { MotorSettings } from "@/lib/generated/MotorSettings";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { buildReport, type ReportInput } from "./reportData";

const meta = twoAxisMeta();

function motorOf(over: Partial<MotorSettings> = {}): MotorSettings {
  return {
    stepper: "stepper_x",
    driver: "tmc5160",
    run_current: 1.4,
    hold_current: 1,
    microsteps: 32,
    motor: null,
    tuning_goal: null,
    extra_hysteresis: null,
    tbl: null,
    toff: null,
    tpfd: null,
    sgt: null,
    sg4_thrs: null,
    semin: null,
    semax: null,
    seup: null,
    sedn: null,
    seimin: null,
    voltage: null,
    overvoltage_vth: null,
    pwm_freq_target: null,
    ...over,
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
    snippet: null,
    unavailable: null,
  };
}

function selectionOf(axes: AxisSelection[], over: Partial<Selection> = {}): Selection {
  return { profile: "performance", choice: "combined", best_y: null, axes, ...over };
}

function inputOf(over: Partial<ReportInput> = {}): ReportInput {
  const rec = recommendation();
  const a: Analysis = analysis();
  return {
    meta,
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

function metaWithSweep(over: Partial<NonNullable<SessionMeta["settings"]>> = {}): SessionMeta {
  return {
    ...meta,
    settings: {
      freq_start: 5,
      freq_end: 135,
      hz_per_sec: 1,
      accel_per_hz: 60,
      sweeping_accel: 400,
      sweeping_period: 1.2,
      ...over,
    },
  };
}

describe("buildReport settings", () => {
  it("lists the labels in a Pulse session's fixed positions, with the fit's max smoothing", () => {
    const withSettings: SessionMeta = { ...metaWithSweep(), mode: "Pulse" };
    const a: Analysis = {
      ...analysis(),
      worst_case: { ...recommendation(), settings: { ...settings, max_smoothing: 0.12 } },
    };
    const report = buildReport(inputOf({ meta: withSettings, axes: [{ axis: "X", analysis: a }] }));
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([
      "SCV",
      "Max smoothing",
      "Sweep",
      "Accel per Hz",
      "Mode",
      "Analysed up to",
    ]);
    expect(report.settings[1]?.value).toBe("0.12 mm");
    expect(report.settings[2]?.value).toBe("5 to 135 Hz at 1 Hz/s");
    expect(report.settings[3]?.value).toBe("60 mm/s²");
    expect(report.settings[4]?.value).toBe("Pulse");
    expect(report.settings[5]?.value).toBe("200 Hz");
    expect(report.settings.some((f) => f?.label.toLowerCase().includes("version"))).toBe(false);
  });

  it("shows Sweeping with the sweeping accel and period for a Sweep session", () => {
    const withSettings: SessionMeta = { ...metaWithSweep(), mode: "Sweep" };
    const report = buildReport(inputOf({ meta: withSettings }));
    expect(report.settings[4]).toEqual({ label: "Mode", value: "Sweeping, 400 mm/s², 1.2 s" });
  });

  it("shows auto when the fit used no max smoothing limit", () => {
    const report = buildReport(inputOf());
    expect(report.settings[1]?.value).toBe("auto");
  });

  it("leaves Sweep, Accel per Hz and Mode null for an import without sweep settings or mode", () => {
    const report = buildReport(inputOf());
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([
      "SCV",
      "Max smoothing",
      null,
      null,
      null,
      "Analysed up to",
    ]);
  });

  it("drops the sweeping accel and period from Mode when either is not set", () => {
    const withSettings: SessionMeta = {
      ...metaWithSweep({ sweeping_accel: null, sweeping_period: null }),
      mode: "Sweep",
    };
    const report = buildReport(inputOf({ meta: withSettings }));
    expect(report.settings[4]).toEqual({ label: "Mode", value: "Sweeping" });
  });

  it("leaves Mode null and keeps Analysed in place when no mode was recorded", () => {
    const report = buildReport(inputOf());
    expect(report.settings[4]).toBeNull();
    expect(report.settings[5]?.label).toBe("Analysed up to");
  });

  it("leaves SCV, Max smoothing and Analysed null when no axis could be fitted", () => {
    const withSettings = metaWithSweep();
    const a: Analysis = { ...analysis(), per_chip: [], worst_case: null };
    const report = buildReport(inputOf({ meta: withSettings, axes: [{ axis: "X", analysis: a }] }));
    expect(report.settings[0]).toBeNull();
    expect(report.settings[1]).toBeNull();
    expect(report.settings[5]).toBeNull();
  });

  it("puts Saved at index 6 for a saved result", () => {
    const report = buildReport(
      inputOf({
        saved: {
          id: "r1",
          label: "after belts",
          createdAt: "2026-11-10T12:00:00Z",
          daemonVersion: "0.9.0",
          explored: false,
        },
      }),
    );
    expect(report.settings[6]).toEqual({ label: "Saved", value: formatTime("2026-11-10T12:00:00Z") });
  });

  it("trims the trailing Saved cell when the result is not saved", () => {
    const report = buildReport(inputOf());
    expect(report.settings).toHaveLength(6);
  });
});

describe("buildReport motors", () => {
  it("is null when no motors were recorded", () => {
    const report = buildReport(inputOf());
    expect(report.motors).toBeNull();
  });

  it("treats a meta from a daemon built before motors existed as none recorded", () => {
    const { motors: _motors, ...withoutMotors } = meta;
    const report = buildReport(inputOf({ meta: withoutMotors as SessionMeta }));
    expect(report.motors).toBeNull();
  });

  it("keeps only stepper_x and stepper_y steppers, sorted by name", () => {
    const motors = [
      motorOf({ stepper: "stepper_z" }),
      motorOf({ stepper: "stepper_y" }),
      motorOf({ stepper: "stepper_x1" }),
      motorOf({ stepper: "stepper_x" }),
    ];
    const report = buildReport(inputOf({ meta: { ...meta, motors } }));
    expect(report.motors?.rows.map((r) => r[0])).toEqual(["stepper_x", "stepper_x1", "stepper_y"]);
  });

  it("shows the plain columns and formats currents and µsteps, without autotune data", () => {
    const motors = [motorOf()];
    const report = buildReport(inputOf({ meta: { ...meta, motors } }));
    expect(report.motors?.autotune).toBe(false);
    expect(report.motors?.columns.map((c) => c.label)).toEqual(["Stepper", "Driver", "Run", "Hold", "µsteps"]);
    expect(report.motors?.rows[0]).toEqual(["stepper_x", "tmc5160", "1.40 A", "1.00 A", "32"]);
  });

  it("shows the autotune columns and formats voltage when any stepper has autotune data", () => {
    const motors = [motorOf({ motor: "ldo-42sth48", tuning_goal: "auto", voltage: 48 })];
    const report = buildReport(inputOf({ meta: { ...meta, motors } }));
    expect(report.motors?.autotune).toBe(true);
    expect(report.motors?.columns.map((c) => c.label)).toEqual([
      "Stepper",
      "Driver",
      "Motor",
      "Run",
      "µsteps",
      "Autotune",
      "V",
    ]);
    expect(report.motors?.rows[0]).toEqual(["stepper_x", "tmc5160", "ldo-42sth48", "1.40 A", "32", "auto", "48"]);
  });

  it("drops a column whose values are all null", () => {
    const motors = [motorOf({ driver: null })];
    const report = buildReport(inputOf({ meta: { ...meta, motors } }));
    expect(report.motors?.columns.map((c) => c.label)).toEqual(["Stepper", "Run", "Hold", "µsteps"]);
  });
});

describe("buildReport picks and axes", () => {
  it("builds a chip pick's context, pick, details and the matching axis", () => {
    const rec: Recommendation = {
      ...recommendation(candidate("zv", 50, { vibrs: 0.028, smoothing: 0.067, max_accel: 9700 })),
      settings: { ...settings, damping_ratio: 0.078, resonance_freq: 49.9 },
    };
    const a: Analysis = {
      ...analysis(),
      per_chip: [
        {
          chip: "a",
          health: "Ok",
          datasets: [
            [0, { name: "a#0", freq_bins: [], psd_x: [], psd_y: [], psd_z: [], psd_sum: [], normalized: true }],
          ],
          windows: [],
          peaks: [],
          recommendation: rec,
        },
      ],
    };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", "a", rec)], { choice: { chip: "a" } }),
      }),
    );
    expect(report.picks[0].context).toBe("X · Performance · a");
    expect(report.picks[0].pick).toBe("ZV at 50.0 Hz");
    expect(report.picks[0].details).toBe("vibrations 2.8% · smoothing 0.067 mm · max accel 9700 mm/s² · ζ 0.078");

    const [axis] = report.axes;
    expect(axis.pickedShaper).toBe("zv");
    expect(axis.spectrogram).toEqual({ chip: "a", point: 0, peaks: null });
    expect(axis.rows.filter((r) => r.picked)).toHaveLength(1);
  });

  it("builds a Combined pick's summed chart with the worst case and the first contributor's spectrogram", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", null, rec, ["a", "b"])]),
      }),
    );
    const [axis] = report.axes;
    expect(axis.chart.kind).toBe("summed");
    expect(axis.spectrogram).toEqual({ chip: "a", point: 0, peaks: null });
    expect(report.picks[0].context).toBe("X · Performance · Combined (a, b)");
  });

  it("names a Combined pick's context after its contributing chips, as recorded", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", null, rec, ["adxl345", "lis2dw ebb36"])]),
      }),
    );
    expect(report.picks[0].context).toBe("X · Performance · Combined (adxl345, lis2dw ebb36)");
  });

  it("falls back to plain Combined when a Combined pick has no recorded contributors", () => {
    const rec = recommendation();
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", null, rec, [])]),
      }),
    );
    expect(report.picks[0].context).toBe("X · Performance · Combined");
  });

  it("carries the contributing chip's own peaks on a Combined pick's spectrogram", () => {
    const rec = recommendation();
    const peaks = {
      peaks: [{ freq: 54.6, level: 1, above_effect: true }],
      detect_threshold: 0.1,
      effect_threshold: 0.3,
    };
    const a: Analysis = {
      ...analysis(),
      per_chip: [
        { ...analysis().per_chip[0], chip: "a", peaks: [[0, peaks]] },
        { ...analysis().per_chip[1], chip: "b" },
      ],
    };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", null, rec, ["a", "b"])]),
      }),
    );
    const [axis] = report.axes;
    expect(axis.spectrogram).toEqual({ chip: "a", point: 0, peaks });
  });

  it("shows no pick, the unavailable text, the first chip's chart and no picked row", () => {
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([
          { axis: "X", chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_recommendation" },
        ]),
      }),
    );
    expect(report.picks[0].pick).toBeNull();
    expect(report.picks[0].details).toBe(UNAVAILABLE_TEXT.no_recommendation);
    const [axis] = report.axes;
    expect(axis.chart.kind).toBe("chip");
    if (axis.chart.kind !== "chip") throw new Error("expected a chip chart");
    expect(axis.chart.chip.chip).toBe("a");
    expect(axis.pickedShaper).toBeNull();
    expect(axis.rows.some((r) => r.picked)).toBe(false);
  });

  it("names the heading from the recommendation's resonance frequency and damping ratio", () => {
    const rec: Recommendation = {
      ...recommendation(),
      settings: { ...settings, resonance_freq: 49.9, damping_ratio: 0.078 },
    };
    const a: Analysis = { ...analysis(), per_chip: [{ ...analysis().per_chip[0], recommendation: rec }] };
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: a }],
        selection: selectionOf([axisSelectionOf("X", "a", rec)]),
      }),
    );
    expect(report.axes[0].heading).toBe("Axis X frequency profile (ω0 49.9 Hz, ζ 0.078)");
  });

  it("shows n/a for the resonance frequency when it is null", () => {
    const report = buildReport(
      inputOf({
        axes: [{ axis: "X", analysis: analysis() }],
        selection: selectionOf([axisSelectionOf("X", "a", recommendation())]),
      }),
    );
    expect(report.axes[0].heading).toBe("Axis X frequency profile (ω0 n/a, ζ 0.100)");
  });
});

describe("buildReport title and explored", () => {
  it("falls back to the session name or id when there is no saved result", () => {
    const report = buildReport(inputOf({ saved: null }));
    expect(report.title).toBe(meta.name ?? meta.id);
    expect(report.explored).toBe(false);
  });

  it("titles a saved result by its label, or its id without one", () => {
    const report = buildReport(
      inputOf({
        saved: {
          id: "r1",
          label: "after belts",
          createdAt: "2026-11-10T12:00:00Z",
          daemonVersion: "0.9.0",
          explored: false,
        },
      }),
    );
    expect(report.title).toBe("after belts");
    expect(report.stem).toBe("after belts");

    const withoutLabel = buildReport(
      inputOf({
        saved: { id: "r1", label: null, createdAt: "2026-11-10T12:00:00Z", daemonVersion: "0.9.0", explored: false },
      }),
    );
    expect(withoutLabel.title).toBe("r1");
  });

  it("is true for a saved result showing an unsaved selection", () => {
    const report = buildReport(
      inputOf({
        saved: { id: "r1", label: null, createdAt: "2026-11-10T12:00:00Z", daemonVersion: "0.9.0", explored: true },
      }),
    );
    expect(report.explored).toBe(true);
  });
});

describe("buildReport footer", () => {
  it("names the build and export time", () => {
    const report = buildReport(inputOf());
    expect(report.footer).toEqual({
      left: `Wobblescope ${BUILD_VERSION}`,
      right: `Exported ${formatTime("2026-12-05T12:00:00Z")}`,
    });
  });
});
