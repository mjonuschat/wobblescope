import { describe, expect, it } from "vitest";

import { formatTime } from "@/lib/format";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import type { BeltHealth } from "@/lib/generated/BeltHealth";
import type { BeltImbalance } from "@/lib/generated/BeltImbalance";
import type { MotorSettings } from "@/lib/generated/MotorSettings";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import { healthGrade } from "@/pages/session/belts/healthGrade";
import { imbalanceText } from "@/pages/session/belts/beltText";
import { beltsComparison, beltsResult, twoAxisMeta, xzBeltsMeta } from "@/test/fixtures";

import { buildBeltsReport, type BeltsReportInput } from "./beltsData";

const MOTOR: MotorSettings = {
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
};

function beltsMeta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    ...twoAxisMeta("belts1"),
    created_at: "2026-12-07T10:15:00Z",
    name: "belts-20261207T101500Z",
    printer: {
      name: "buster",
      klipper_version: "v0.13.0-827",
      mcu_firmware: [],
      square_corner_velocity: null,
      damping_ratio_x: null,
      damping_ratio_y: null,
    },
    settings: {
      freq_start: 5,
      freq_end: 135,
      hz_per_sec: 1,
      accel_per_hz: 60,
      sweeping_accel: 400,
      sweeping_period: 1.2,
    },
    mode: "Sweep",
    ...over,
  };
}

function inputOf(over: Partial<BeltsReportInput> = {}): BeltsReportInput {
  return {
    meta: beltsMeta(),
    analysis: beltsComparison(),
    exportedAt: new Date("2026-12-07T10:40:00Z"),
    ...over,
  };
}

describe("buildBeltsReport settings", () => {
  it("lists Sweep, Accel per Hz, Mode, Chip, Analysed up to and a trailing null in fixed positions", () => {
    const report = buildBeltsReport(inputOf());
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([
      "Sweep",
      "Accel per Hz",
      "Mode",
      "Chip",
      "Analysed up to",
      null,
    ]);
    expect(report.settings[0]).toEqual({ label: "Sweep", value: "5 to 135 Hz at 1 Hz/s" });
    expect(report.settings[1]).toEqual({ label: "Accel per Hz", value: "60 mm/s²" });
    expect(report.settings[2]).toEqual({ label: "Mode", value: "Sweeping, 400 mm/s², 1.2 s" });
    expect(report.settings[3]).toEqual({ label: "Chip", value: "adxl345" });
    expect(report.settings[4]).toEqual({ label: "Analysed up to", value: "200 Hz" });
    expect(report.settings[5]).toBeNull();
  });

  it("names Pulse for a Pulse session", () => {
    const report = buildBeltsReport(inputOf({ meta: beltsMeta({ mode: "Pulse" }) }));
    expect(report.settings[2]).toEqual({ label: "Mode", value: "Pulse" });
  });

  it("leaves the Mode null when the mode is unknown but sweep settings were recorded", () => {
    const report = buildBeltsReport(inputOf({ meta: beltsMeta({ mode: null }) }));
    expect(report.settings[0]).toEqual({ label: "Sweep", value: "5 to 135 Hz at 1 Hz/s" });
    expect(report.settings[2]).toBeNull();
  });

  it("leaves the first three null and keeps Chip and Analysed up to without recorded settings", () => {
    const report = buildBeltsReport(inputOf({ meta: beltsMeta({ settings: null, mode: null }) }));
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([null, null, null, "Chip", "Analysed up to", null]);
    expect(report.settings[3]).toEqual({ label: "Chip", value: "adxl345" });
    expect(report.settings[4]).toEqual({ label: "Analysed up to", value: "200 Hz" });
  });
});

describe("buildBeltsReport similarity", () => {
  it("rounds the similarity to one decimal with a percent sign", () => {
    const report = buildBeltsReport(
      inputOf({ analysis: beltsComparison("adxl345", beltsResult({ similarity: 96.15 })) }),
    );
    expect(report.similarity).toBe("96.2%");
  });

  it("shows a dash for NaN and infinite similarities", () => {
    for (const similarity of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const report = buildBeltsReport(inputOf({ analysis: beltsComparison("adxl345", beltsResult({ similarity })) }));
      expect(report.similarity).toBe("–");
    }
  });
});

describe("buildBeltsReport belt level and health", () => {
  it("matches imbalanceText for every imbalance state", () => {
    const imbalances: BeltImbalance[] = [
      { state: "Found", figure: 1 / 1.2, lo_hz: 35, hi_hz: 65, stronger: "A" },
      { state: "Found", figure: 0, lo_hz: 115, hi_hz: 145, stronger: "B" },
      { state: "NoneFound", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null },
      { state: "Unavailable", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null },
    ];
    for (const imbalance of imbalances) {
      const report = buildBeltsReport(inputOf({ analysis: beltsComparison("adxl345", beltsResult({ imbalance })) }));
      expect(report.beltLevel).toBe(imbalanceText(imbalance));
    }
  });

  it("matches the belt A Found sentence from the brief", () => {
    const report = buildBeltsReport(
      inputOf({
        analysis: beltsComparison(
          "adxl345",
          beltsResult({ imbalance: { state: "Found", figure: 1 / 1.2, lo_hz: 35, hi_hz: 65, stronger: "A" } }),
        ),
      }),
    );
    expect(report.beltLevel).toBe("Belt A has a median of 1.2x belt B's power from 35 to 65 Hz");
  });

  it.each<[BeltHealth, string]>([
    ["Excellent", "Excellent (experimental)"],
    ["Good", "Good (experimental)"],
    ["Acceptable", "Acceptable (experimental)"],
    ["PotentialIssue", "Potential signs of an issue (experimental)"],
    ["LikelyIssue", "Likely an issue (experimental)"],
    ["IssueDetected", "Issue detected (experimental)"],
    ["Unknown", "Unknown (experimental)"],
  ])("grades %s as %s", (health, expected) => {
    const report = buildBeltsReport(inputOf({ analysis: beltsComparison("adxl345", beltsResult({ health })) }));
    expect(report.health).toBe(expected);
    expect(report.health).toBe(`${healthGrade(health)} (experimental)`);
  });
});

describe("buildBeltsReport offsets", () => {
  it("letters the columns in pair order with one decimal and units", () => {
    const report = buildBeltsReport(inputOf());
    expect(report.offsets).toEqual([
      { letter: "α", frequencyDelta: "0.0 Hz", amplitudeDelta: "0.0 %" },
      { letter: "β", frequencyDelta: "50.0 Hz", amplitudeDelta: "12.3 %" },
    ]);
  });

  it("is empty when no peaks were paired", () => {
    const report = buildBeltsReport(inputOf({ analysis: beltsComparison("adxl345", beltsResult({ offsets: [] })) }));
    expect(report.offsets).toEqual([]);
  });
});

describe("buildBeltsReport title, motors and footer", () => {
  it("titles the report by the session name and falls back to the id", () => {
    expect(buildBeltsReport(inputOf()).title).toBe("belts-20261207T101500Z");

    const unnamed = buildBeltsReport(inputOf({ meta: beltsMeta({ name: null }) }));
    expect(unnamed.title).toBe("belts1");
    expect(unnamed.stem).toBe("belts1");
  });

  it("subtitles the comparison with the date, printer and Klipper version", () => {
    const report = buildBeltsReport(inputOf());
    expect(report.subtitle).toBe(
      `Belts comparison · ${formatTime("2026-12-07T10:15:00Z")} · buster · Klipper v0.13.0-827`,
    );
  });

  it("is null when no motors were recorded", () => {
    const report = buildBeltsReport(inputOf());
    expect(report.motors).toBeNull();
  });

  it("treats a meta from a daemon built before motors existed as none recorded", () => {
    const { motors: _motors, ...withoutMotors } = beltsMeta();
    const report = buildBeltsReport(inputOf({ meta: withoutMotors as SessionMeta }));
    expect(report.motors).toBeNull();
  });

  it("names the exported analysis chip", () => {
    const report = buildBeltsReport(inputOf({ analysis: beltsComparison("lis2dw ebb36") }));
    expect(report.chip).toBe("lis2dw ebb36");
  });

  it("names the build on the left and the export time on the right of the footer", () => {
    const report = buildBeltsReport(inputOf());
    expect(report.footer.right).toBe(`Exported ${formatTime("2026-12-07T10:40:00Z")}`);
    expect(report.footer.left).toMatch(/^Wobblescope /);
  });

  it("passes the shown result through", () => {
    const analysis: BeltsAnalysis = beltsComparison();
    const report = buildBeltsReport(inputOf({ analysis }));
    expect(report.result).toBe(analysis.result);
  });

  it("throws a clear error when the analysis has no result", () => {
    const analysis: BeltsAnalysis = { ...beltsComparison(), result: null };
    expect(() => buildBeltsReport(inputOf({ analysis }))).toThrow();
  });
});

describe("buildBeltsReport on CoreXZ", () => {
  const motor = (stepper: string) => ({ ...MOTOR, stepper });
  const motors = ["stepper_x", "stepper_y", "stepper_z"].map(motor);
  const xzMeta = (): SessionMeta => ({ ...beltsMeta({ motors }), segments: xzBeltsMeta().segments });
  const steppers = (meta: SessionMeta) => buildBeltsReport(inputOf({ meta })).motors?.rows.map((row) => row[0]);

  it("the_x_z_belts_report_lists_the_x_and_z_motors", () => {
    expect(steppers(xzMeta())).toEqual(["stepper_x", "stepper_z"]);
    expect(steppers(beltsMeta({ motors }))).toEqual(["stepper_x", "stepper_y"]);
  });

  it("names the belts X and Z", () => {
    const imbalance: BeltImbalance = { state: "Found", figure: 0.5, lo_hz: 35, hi_hz: 65, stronger: "B" };
    const analysis = beltsComparison("adxl345", beltsResult({ imbalance }));
    const report = buildBeltsReport(inputOf({ meta: xzMeta(), analysis }));
    expect(report.names.a).toBe("X");
    expect(report.beltLevel).toBe("Belt Z has a median of 2.0x belt X's power from 35 to 65 Hz");
  });
});
