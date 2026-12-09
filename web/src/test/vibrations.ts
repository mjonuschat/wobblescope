import type { MotorResult } from "@/lib/generated/MotorResult";
import type { VibrationsResult } from "@/lib/generated/VibrationsResult";

export function motorResult(overrides: Partial<MotorResult> = {}): MotorResult {
  return {
    freqs: [10, 20, 30, 40, 50],
    profiles: [
      [0, [1, 2, 4, 2, 1]],
      [90, [1, 3, 5, 3, 1]],
    ],
    combined: [1, 2.5, 4.5, 2.5, 1],
    fr: 30,
    zeta: 0.123,
    peak_index: 2,
    low_freq_warning: false,
    high_freq_warning: false,
    ...overrides,
  };
}

/**
 * A small vibrations result: 9 angles (0 to 360 in steps of 45), 4 speeds, a grid with a zero cell and
 * two peaks, one good speed zone and one good angle zone.
 */
export function vibrationsResult(overrides: Partial<VibrationsResult> = {}): VibrationsResult {
  const angles = [0, 45, 90, 135, 180, 225, 270, 315, 360];
  const speeds = [20, 40, 60, 80];
  return {
    steps: [],
    speeds,
    angles,
    angle_energy: [1, 2, 3, 2, 1, 2, 3, 2, 1],
    grid: angles.map((_, a) => speeds.map((_, s) => (a === 0 && s === 0 ? 0 : (a + 1) * (s + 1) * 0.5))),
    speed_min: [1, 2, 1, 1],
    speed_max: [3, 6, 4, 5],
    speed_variance: [0.5, 1, 0.8, 0.9],
    vibration_metric: [0.2, 1, 0.3, 0.9],
    peaks: [1, 3],
    peak_speeds: [40, 80],
    good_speeds: [{ start: 2, end: 4, energy: 12.5 }],
    good_angles: [{ start: 1, end: 4, energy: 20 }],
    symmetry: 87.65,
    motor: motorResult(),
    measured: [],
    analysed_up_to: null,
    above_range_share: 0,
    core_version: "0.0.0",
    ...overrides,
  };
}

function linspace(start: number, stop: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => start + ((stop - start) * i) / (n - 1));
}

/**
 * A vibrations result shaped like the real one: 720 angles every half degree from 0 up to but not
 * including 360, and speeds from linspace(10, 100, 7).
 */
export function linspaceVibrationsResult(overrides: Partial<VibrationsResult> = {}): VibrationsResult {
  const angles = Array.from({ length: 720 }, (_, i) => i * 0.5);
  const speeds = linspace(10, 100, 7);
  return vibrationsResult({
    angles,
    speeds,
    angle_energy: angles.map((a) => 1 + Math.sin((a * Math.PI) / 180) ** 2),
    grid: angles.map((_, a) => speeds.map((_, s) => (a + 1) * (s + 1) * 0.001)),
    speed_min: speeds.map(() => 1),
    speed_max: speeds.map(() => 2),
    speed_variance: speeds.map(() => 0.5),
    vibration_metric: speeds.map(() => 0.5),
    peaks: [1, 3],
    peak_speeds: [speeds[1], speeds[3]],
    good_speeds: [{ start: 1, end: 3, energy: 1 }],
    ...overrides,
  });
}

/**
 * A vibrations result shaped like a real run: 100 speeds from 2 to 200 mm/s, 360 whole-degree
 * angles, six peaks (three within 8 mm/s) and two good speed zones. Every value follows a fixed
 * formula, so one call always gives the same result.
 */
export function realisticVibrationsResult(overrides: Partial<VibrationsResult> = {}): VibrationsResult {
  const speeds = Array.from({ length: 100 }, (_, i) => 2 + 2 * i);
  const angles = Array.from({ length: 360 }, (_, i) => i);
  const peakSpeeds = [36, 72, 118, 122, 126, 170];
  const peaks = peakSpeeds.map((speed) => speeds.indexOf(speed));
  const bump = (speed: number) => peakSpeeds.reduce((sum, p) => sum + Math.exp(-(((speed - p) / 6) ** 2)), 0);
  const metric = (speed: number) => 0.5 + 3 * bump(speed);
  return vibrationsResult({
    speeds,
    angles,
    angle_energy: angles.map(
      (a) => 1e8 * (1 + 0.25 * Math.sin((2 * a * Math.PI) / 180) + 0.1 * Math.sin((7 * a * Math.PI) / 180 + 0.5)),
    ),
    grid: angles.map((a) =>
      speeds.map((s) => (0.3 + 0.7 * (0.5 + 0.5 * Math.sin((2 * a * Math.PI) / 180 + s / 40))) * (0.5 + bump(s))),
    ),
    speed_min: speeds.map((s) => 0.4 + 0.2 * bump(s)),
    speed_max: speeds.map((s) => 0.8 + 0.6 * bump(s)),
    speed_variance: speeds.map(() => 0.7),
    vibration_metric: speeds.map(metric),
    peaks,
    peak_speeds: peakSpeeds,
    good_speeds: [
      { start: 20, end: 31, energy: 3.1 },
      { start: 65, end: 76, energy: 2.4 },
    ],
    good_angles: [{ start: 40, end: 130, energy: 30 }],
    symmetry: 81.8,
    ...overrides,
  });
}
