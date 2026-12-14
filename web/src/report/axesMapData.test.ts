import { describe, expect, it } from "vitest";

import { formatTime } from "@/lib/format";
import { BUILD_VERSION } from "@/lib/version";
import type { AxesMapChip } from "@/lib/generated/AxesMapChip";
import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";
import type { ChipMeta } from "@/lib/generated/ChipMeta";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import { CONFIG_WORDS, QUALITY_WORDS, STATE_WORDS } from "@/pages/session/axesMapFormat";
import { calibrationMeta } from "@/test/calibration";

import { buildAxesMapReport, type AxesMapReportInput } from "./axesMapData";

type Analysed = Extract<AxesMapChip, { state: "Analysed" }>;

function axis(over: Partial<AxisMatch> = {}): AxisMatch {
  return {
    state: "measured",
    chip_axis: "X",
    negative: false,
    confidence: 1,
    tilt_deg: 1.7,
    peaks: [80, 2, 1],
    peak_velocity: 80,
    peak_time_s: 0.2,
    ...over,
  };
}

const notDetermined = (): AxisMatch =>
  axis({ state: "not_determined", chip_axis: null, confidence: 0, tilt_deg: 0, peaks: [0, 0, 0], peak_velocity: 0 });

const curves = (): AxesMapResult["curves"] =>
  [0, 1, 2].map(() => ({
    t: [0, 0.1],
    velocity: [
      [0, 0],
      [0, 0],
      [0, 0],
    ],
  })) as AxesMapResult["curves"];

function result(over: Partial<AxesMapResult> = {}): AxesMapResult {
  return {
    chip: "adxl345",
    state: "complete",
    map: "x, -z, y",
    configured_map: null,
    axes: [
      axis({ chip_axis: "X" }),
      axis({ chip_axis: "Z", negative: true, peak_velocity: -79 }),
      axis({ chip_axis: "Y" }),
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
    curves: curves(),
    core_version: "0.1.0",
    ...over,
  };
}

function analysed(over: Partial<AxesMapResult> = {}, chip = "adxl345"): Analysed {
  return { state: "Analysed", chip, health: "Ok", health_notes: [], result: result(over) };
}

function chipMeta(name: string, over: Partial<ChipMeta> = {}): ChipMeta {
  return {
    name,
    chip_type: "adxl345",
    nominal_rate_hz: 3200,
    observed_rate_hz: 3200,
    axes_map: null,
    mounting: null,
    health: "Ok",
    health_notes: [],
    ...over,
  };
}

function axesMapMeta(over: Partial<SessionMeta> = {}): SessionMeta {
  return {
    ...calibrationMeta("s1"),
    name: "axesmap-20261211T090000Z",
    printer: {
      name: "buster",
      klipper_version: "v0.13.0-827",
      mcu_firmware: [],
      square_corner_velocity: null,
      damping_ratio_x: null,
      damping_ratio_y: null,
    },
    axes_map_run: { speed: 80, accel: 1500, z_height: 20, travel_speed: 150, max_z_velocity: 100, max_z_accel: 3000 },
    probe_points: [{ position: [135.5, 139, 20] }],
    chips: [chipMeta("adxl345")],
    ...over,
  };
}

function inputOf(over: Partial<AxesMapReportInput> = {}): AxesMapReportInput {
  return {
    meta: axesMapMeta(),
    chip: chipMeta("adxl345"),
    outcome: analysed(),
    exportedAt: new Date("2026-12-11T09:30:00Z"),
    ...over,
  };
}

describe("buildAxesMapReport settings", () => {
  it("lists Speed, Acceleration, Probe point, Chip, Mounted on and Type", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.settings.map((f) => f?.label ?? null)).toEqual([
      "Speed",
      "Acceleration",
      "Probe point",
      "Chip",
      "Mounted on",
      "Type",
    ]);
    expect(report.settings[0]).toEqual({ label: "Speed", value: "80 mm/s" });
    expect(report.settings[1]).toEqual({ label: "Acceleration", value: "1500 mm/s²" });
    expect(report.settings[2]).toEqual({ label: "Probe point", value: "X: 135.5, Y: 139, Z: 20" });
    expect(report.settings[3]).toEqual({ label: "Chip", value: "adxl345" });
    expect(report.settings[4]).toEqual({ label: "Mounted on", value: "Toolhead" });
    expect(report.settings[5]).toEqual({ label: "Type", value: "adxl345" });
  });

  it("nulls Speed and Acceleration without a recorded axes map run, keeping the positions", () => {
    const report = buildAxesMapReport(inputOf({ meta: axesMapMeta({ axes_map_run: null }) }));
    expect(report.settings[0]).toBeNull();
    expect(report.settings[1]).toBeNull();
    expect(report.settings[2]).not.toBeNull();
  });

  it("defaults Mounted on to Toolhead and nulls Type without a recorded chip", () => {
    const report = buildAxesMapReport(inputOf({ chip: null }));
    expect(report.settings[4]).toEqual({ label: "Mounted on", value: "Toolhead" });
    expect(report.settings[5]).toBeNull();
  });
});

describe("buildAxesMapReport detected and configured map", () => {
  it("shows the detected map formatted with spaces", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.detected).toBe("x, -z, y");
  });

  it("shows not determined when the map could not be found", () => {
    const report = buildAxesMapReport(inputOf({ outcome: analysed({ map: null, config_check: null }) }));
    expect(report.detected).toBe("not determined");
    expect(report.configured.note).toBeNull();
  });

  it("notes a complete and matching configured map", () => {
    const report = buildAxesMapReport(
      inputOf({ outcome: analysed({ configured_map: "x,-z,y", config_check: "already_correct" }) }),
    );
    expect(report.configured).toEqual({ map: "x, -z, y", note: CONFIG_WORDS.already_correct });
  });

  it("notes a complete and differing configured map", () => {
    const report = buildAxesMapReport(
      inputOf({ outcome: analysed({ configured_map: "x,y,z", config_check: "does_not_match" }) }),
    );
    expect(report.configured).toEqual({ map: "x, y, z", note: CONFIG_WORDS.does_not_match });
  });

  it("shows the default map when none is configured, with a note whenever config_check is set", () => {
    const report = buildAxesMapReport(
      inputOf({ outcome: analysed({ configured_map: null, config_check: "does_not_match" }) }),
    );
    expect(report.configured).toEqual({ map: "x, y, z", note: CONFIG_WORDS.does_not_match });
  });
});

describe("buildAxesMapReport quality", () => {
  it.each<["Ok" | "Warning" | "Error"]>([["Ok"], ["Warning"], ["Error"]])(
    "matches the page's word for %s",
    (status) => {
      const report = buildAxesMapReport(inputOf({ outcome: analysed({ quality: { status, messages: [] } }) }));
      expect(report.quality).toEqual(QUALITY_WORDS[status]);
    },
  );
});

describe("buildAxesMapReport rows", () => {
  it("lists X, Y, Z with chip axis, state, confidence and tilt", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.rows[0]).toEqual({ axis: "X", chipAxis: "x", state: "Measured", confidence: "100%", tilt: "1.7°" });
    expect(report.rows[1]).toEqual({
      axis: "Y",
      chipAxis: "-z",
      state: "Measured",
      confidence: "100%",
      tilt: "1.7°",
    });
  });

  it("shows an inferred axis with dashes for confidence and tilt", () => {
    const report = buildAxesMapReport(
      inputOf({
        outcome: analysed({
          axes: [axis({ state: "virtual", chip_axis: "Y", confidence: 0, tilt_deg: 0 }), axis(), axis()],
        }),
      }),
    );
    expect(report.rows[0]).toEqual({
      axis: "X",
      chipAxis: "y",
      state: STATE_WORDS.virtual,
      confidence: "–",
      tilt: "–",
    });
  });

  it("shows a not-determined axis with dashes", () => {
    const report = buildAxesMapReport(inputOf({ outcome: analysed({ axes: [notDetermined(), axis(), axis()] }) }));
    expect(report.rows[0]).toEqual({
      axis: "X",
      chipAxis: "–",
      state: STATE_WORDS.not_determined,
      confidence: "–",
      tilt: "–",
    });
  });
});

describe("buildAxesMapReport title, subtitle and footer", () => {
  it("titles the report by the session name and falls back to the id", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.title).toBe("axesmap-20261211T090000Z");

    const unnamed = buildAxesMapReport(inputOf({ meta: axesMapMeta({ name: null }) }));
    expect(unnamed.title).toBe("s1");
    expect(unnamed.stem).toBe("s1");
  });

  it("subtitles the calibration with the date, printer and Klipper version", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.subtitle).toBe(
      `Axes map calibration · ${formatTime(axesMapMeta().created_at)} · buster · Klipper v0.13.0-827`,
    );
  });

  it("names the build on the left and the export time on the right of the footer", () => {
    const report = buildAxesMapReport(inputOf());
    expect(report.footer.right).toBe(`Exported ${formatTime("2026-12-11T09:30:00Z")}`);
    expect(report.footer.left).toBe(`Wobblescope ${BUILD_VERSION}`);
  });

  it("passes the analysed result through", () => {
    const outcome = analysed();
    const report = buildAxesMapReport(inputOf({ outcome }));
    expect(report.result).toBe(outcome.result);
  });
});
