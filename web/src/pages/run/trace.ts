import type { EChartsCoreOption } from "echarts/core";

import { axisTooltip } from "@/components/charts/common";
import type { ChipLive } from "@/lib/generated/ChipLive";
import type { Direction } from "@/lib/generated/Direction";
import type { TestState } from "@/lib/generated/TestState";
import { type ChartTheme, DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";

export interface Trace {
  chip: string;
  points: [number, number][];
}

export interface Traces {
  key: string;
  series: Trace[];
}

export const NO_TRACES: Traces = { key: "", series: [] };

/** The signal along `axis`. A diagonal moves two axes, so its signal is the two combined. */
export function levelOf(chip: ChipLive, axis: Direction | null): number | null {
  if (!chip.level) return null;
  if (axis !== null && typeof axis === "object") {
    // An `Angle` lies in the X and Y plane, between the two axes.
    const moved = "Vector" in axis ? axis.Vector : [1, 1, 0];
    return Math.hypot(...chip.level.filter((_, i) => moved[i] !== 0));
  }
  return chip.level[axis === "Y" ? 1 : 0];
}

/**
 * Adds what `test` shows to `old`: for each chip, its signal at the frequency Klipper reported.
 * A frequency already on the trace keeps the larger signal, so the line has one point per Hz.
 * Returns `old` itself when nothing changed.
 */
export function extend(old: Traces, test: TestState): Traces {
  const key = `${test.id}:${test.segment}`;
  const base = old.key === key ? old : { key, series: [] };
  const hz = test.frequency_hz;
  if (hz === null) return base === old ? old : base;
  let changed = base !== old;
  const series = test.chips.map((chip) => {
    const before = base.series.find((s) => s.chip === chip.chip) ?? { chip: chip.chip, points: [] };
    const level = levelOf(chip, test.axis);
    if (level === null) return before;
    const last = before.points[before.points.length - 1];
    if (last && last[0] === hz) {
      if (level <= last[1]) return before;
      changed = true;
      return { ...before, points: [...before.points.slice(0, -1), [hz, level] as [number, number]] };
    }
    changed = true;
    return { ...before, points: [...before.points, [hz, level] as [number, number]] };
  });
  return changed ? { key, series } : old;
}

export function liveSignalOption(
  series: Trace[],
  range: [number, number],
  theme: ChartTheme = DEFAULT_CHART_THEME,
): EChartsCoreOption {
  return {
    backgroundColor: "transparent",
    textStyle: { color: theme.text },
    animation: false,
    color: [theme.accent, ...theme.series],
    tooltip: axisTooltip("Hz", (value) => `${value.toFixed(1)} mm/s²`),
    legend: series.length > 1 ? { type: "scroll", top: 0, textStyle: { color: theme.text } } : undefined,
    grid: { top: series.length > 1 ? 36 : 16, left: 64, right: 24, bottom: 36 },
    xAxis: {
      type: "value",
      name: "Hz",
      nameLocation: "middle",
      nameGap: 24,
      // The range is known before the sweep starts, so the axis does not rescale as points arrive.
      min: range[0],
      max: range[1],
      splitLine: { lineStyle: { color: theme.grid } },
    },
    yAxis: { type: "value", name: "mm/s²", splitLine: { lineStyle: { color: theme.grid } } },
    series: series.map((s) => ({
      name: s.chip,
      type: "line",
      showSymbol: false,
      data: s.points,
    })),
  };
}
