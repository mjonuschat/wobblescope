import { describe, expect, it } from "vitest";

import { vibrationsResult } from "@/test/vibrations";
import { twoAxisMeta } from "@/test/fixtures";
import { formatTime } from "@/lib/format";
import type { MotorSettings } from "@/lib/generated/MotorSettings";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { buildVibrationsReport, type VibrationsReportInput } from "./vibrationsData";

function vibrationsMeta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    ...twoAxisMeta("vib1"),
    created_at: "2026-12-07T10:15:00Z",
    name: "vibrations-20261207T101500Z",
    printer: {
      name: "buster",
      klipper_version: "v0.13.0-827",
      mcu_firmware: [],
      square_corner_velocity: null,
      damping_ratio_x: null,
      damping_ratio_y: null,
    },
    vibrations_run: {
      size: 100,
      z_height: 20,
      max_speed: 200,
      speed_increment: 2,
      accel: 3000,
      travel_speed: 120,
      min_speed: 2,
      kinematics: "corexy",
    },
    ...over,
  };
}

function inputOf(over: Partial<VibrationsReportInput> = {}): VibrationsReportInput {
  return {
    meta: vibrationsMeta(),
    result: vibrationsResult(),
    chips: ["adxl345"],
    shownChip: null,
    maxFreq: 200,
    exportedAt: new Date("2026-12-07T10:40:00Z"),
    ...over,
  };
}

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

describe("buildVibrationsReport settings", () => {
  it("lists Size, Speed, Kinematics, Acceleration, Travel speed and Z height in fixed positions", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([
      "Size",
      "Speed",
      "Kinematics",
      "Acceleration",
      "Travel speed",
      "Z height",
    ]);
    expect(report.settings[0]).toEqual({ label: "Size", value: "100 mm" });
    expect(report.settings[1]).toEqual({ label: "Speed", value: "2 to 200 mm/s in 2 mm/s steps" });
    expect(report.settings[2]).toEqual({ label: "Kinematics", value: "CoreXY" });
    expect(report.settings[3]).toEqual({ label: "Acceleration", value: "3000 mm/s²" });
    expect(report.settings[4]).toEqual({ label: "Travel speed", value: "120 mm/s" });
    expect(report.settings[5]).toEqual({ label: "Z height", value: "20 mm" });
  });

  it("names cartesian and limited_corexy for display, and leaves anything else as recorded", () => {
    const cartesian = buildVibrationsReport(
      inputOf({
        meta: vibrationsMeta({ vibrations_run: { ...vibrationsMeta().vibrations_run!, kinematics: "cartesian" } }),
      }),
    );
    expect(cartesian.settings[2]).toEqual({ label: "Kinematics", value: "Cartesian" });

    const limited = buildVibrationsReport(
      inputOf({
        meta: vibrationsMeta({ vibrations_run: { ...vibrationsMeta().vibrations_run!, kinematics: "limited_corexy" } }),
      }),
    );
    expect(limited.settings[2]).toEqual({ label: "Kinematics", value: "Limited CoreXY" });

    const other = buildVibrationsReport(
      inputOf({
        meta: vibrationsMeta({ vibrations_run: { ...vibrationsMeta().vibrations_run!, kinematics: "delta" } }),
      }),
    );
    expect(other.settings[2]).toEqual({ label: "Kinematics", value: "delta" });
  });

  it("leaves all six settings null when no vibrations run was recorded", () => {
    const report = buildVibrationsReport(inputOf({ meta: vibrationsMeta({ vibrations_run: null }) }));
    expect(report.settings).toEqual([null, null, null, null, null, null]);
  });

  it("notes the analysed cutoff on the Speed value when the result stops early", () => {
    const report = buildVibrationsReport(inputOf({ result: vibrationsResult({ analysed_up_to: 125 }) }));
    expect(report.settings[1]).toEqual({
      label: "Speed",
      value: "2 to 200 mm/s in 2 mm/s steps (analysed up to 125 mm/s)",
    });
  });

  it("prints a fractional analysed cutoff with one decimal on the Speed value", () => {
    const report = buildVibrationsReport(inputOf({ result: vibrationsResult({ analysed_up_to: 125.5 }) }));
    expect(report.settings[1]).toEqual({
      label: "Speed",
      value: "2 to 200 mm/s in 2 mm/s steps (analysed up to 125.5 mm/s)",
    });
  });
});

describe("buildVibrationsReport chip", () => {
  it("names the session's only chip", () => {
    const report = buildVibrationsReport(inputOf({ chips: ["adxl345"], shownChip: null }));
    expect(report.chip).toBe("adxl345");
  });

  it("names both chips of a pair and all three of a triple shown together", () => {
    const pair = buildVibrationsReport(inputOf({ chips: ["a", "b"], shownChip: null }));
    expect(pair.chip).toBe("All chips: a and b");

    const triple = buildVibrationsReport(inputOf({ chips: ["a", "b", "c"], shownChip: null }));
    expect(triple.chip).toBe("All chips: a, b and c");
  });

  it("names the shown chip when one is picked", () => {
    const report = buildVibrationsReport(inputOf({ chips: ["a", "b"], shownChip: "b" }));
    expect(report.chip).toBe("b");
  });
});

describe("buildVibrationsReport ranges", () => {
  it("numbers the speed ranges from 1 with one decimal on both ends", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.speedRanges).toEqual([{ number: 1, text: "60.0 to 80.0 mm/s" }]);
  });

  it("writes whole angle degrees without a decimal and halves with one", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.angleRanges).toEqual([{ number: 1, text: "45 to 135°" }]);
  });

  it("keeps empty ranges empty", () => {
    const report = buildVibrationsReport(inputOf({ result: vibrationsResult({ good_speeds: [], good_angles: [] }) }));
    expect(report.speedRanges).toEqual([]);
    expect(report.angleRanges).toEqual([]);
  });
});

describe("buildVibrationsReport symmetry and motor", () => {
  it("rounds the symmetry score to one decimal", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.symmetry).toBe("symmetry 87.7%");
  });

  it("says when the symmetry cannot be scored", () => {
    const report = buildVibrationsReport(inputOf({ result: vibrationsResult({ symmetry: null }) }));
    expect(report.symmetry).toBe("symmetry not available");
  });

  it("names the motor resonance frequency and damping ratio in the heading", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.motorHeading).toBe("Motor frequency profile (ω0 30 Hz, ζ 0.123)");
    expect(report.motorNote).toBeNull();
  });

  it("leaves the damping ratio out of the heading when it is null", () => {
    const report = buildVibrationsReport(
      inputOf({ result: vibrationsResult({ motor: { ...vibrationsResult().motor!, zeta: null } }) }),
    );
    expect(report.motorHeading).toBe("Motor frequency profile (ω0 30 Hz)");
    expect(report.motorNote).toBeNull();
  });

  it("points at a single chip when all chips together have no motor profile", () => {
    const report = buildVibrationsReport(
      inputOf({ result: vibrationsResult({ motor: null }), chips: ["a", "b"], shownChip: null }),
    );
    expect(report.motorHeading).toBe("Motor frequency profile");
    expect(report.motorNote).toBe("No motor resonance profile for all chips; pick a chip to see its profile");
  });

  it("says the resonance was not found for a chip without a motor profile", () => {
    const report = buildVibrationsReport(
      inputOf({ result: vibrationsResult({ motor: null }), chips: ["a", "b"], shownChip: "b" }),
    );
    expect(report.motorHeading).toBe("Motor frequency profile");
    expect(report.motorNote).toBe("The motor resonance was not found");
  });
});

describe("buildVibrationsReport title, motors and footer", () => {
  it("titles the report by the session name and falls back to the id", () => {
    expect(buildVibrationsReport(inputOf()).title).toBe("vibrations-20261207T101500Z");

    const unnamed = buildVibrationsReport(inputOf({ meta: vibrationsMeta({ name: null }) }));
    expect(unnamed.title).toBe("vib1");
    expect(unnamed.stem).toBe("vib1");
  });

  it("subtitles the profile with the date, printer and Klipper version", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.subtitle).toBe(
      `Vibrations profile · ${formatTime("2026-12-07T10:15:00Z")} · buster · Klipper v0.13.0-827`,
    );
  });

  it("is null when no motors were recorded", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.motors).toBeNull();
  });

  it("treats a meta from a daemon built before motors existed as none recorded", () => {
    const { motors: _motors, ...withoutMotors } = vibrationsMeta();
    const report = buildVibrationsReport(inputOf({ meta: withoutMotors as SessionMeta }));
    expect(report.motors).toBeNull();
  });

  it("keeps only stepper_x and stepper_y steppers", () => {
    const motors = [motorOf({ stepper: "stepper_z" }), motorOf({ stepper: "stepper_y" }), motorOf()];
    const report = buildVibrationsReport(inputOf({ meta: vibrationsMeta({ motors }) }));
    expect(report.motors?.rows.map((r) => r[0])).toEqual(["stepper_x", "stepper_y"]);
  });

  it("names the build on the left and the export time on the right of the footer", () => {
    const report = buildVibrationsReport(inputOf());
    expect(report.footer.right).toBe(`Exported ${formatTime("2026-12-07T10:40:00Z")}`);
    expect(report.footer.left).toMatch(/^Wobblescope /);
  });

  it("passes the shown result, kinematics, angular step and max frequency through", () => {
    const result = vibrationsResult();
    const report = buildVibrationsReport(inputOf({ result, maxFreq: 400 }));
    expect(report.result).toBe(result);
    expect(report.kinematics).toBe("corexy");
    expect(report.angularStep).toBeNull();
    expect(report.maxFreq).toBe(400);
  });
});
