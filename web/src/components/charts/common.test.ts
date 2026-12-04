import { describe, expect, it } from "vitest";

import { DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";

import { interp, zoomControls } from "./common";

describe("interp", () => {
  it("returns the samples themselves at the knots", () => {
    expect(interp([4, 6, 8], [2, 6, 10], 4)).toBe(2);
    expect(interp([4, 6, 8], [2, 6, 10], 6)).toBe(6);
  });

  it("interpolates linearly between samples", () => {
    expect(interp([4, 6], [2, 6], 5)).toBe(4);
  });

  it("holds the end samples outside the range", () => {
    expect(interp([4, 6], [2, 6], 2)).toBe(2);
    expect(interp([4, 6], [2, 6], 9)).toBe(6);
  });
});

describe("zoomControls", () => {
  type Zoom = {
    toolbox: { top: number; feature: Record<string, { yAxisIndex?: string; brushStyle: { borderColor: string } }> };
    dataZoom: { type: string; xAxisIndex: number; yAxisIndex?: number }[];
  };

  it.each([
    [false, "none", [{ type: "inside", xAxisIndex: 0 }]],
    [true, undefined, [{ type: "inside", xAxisIndex: 0, yAxisIndex: 0 }]],
  ])("zoomControls(%s) sets the axes and hides the toolbox", (both, yAxisIndex, dataZoom) => {
    const option = zoomControls(both as boolean, DEFAULT_CHART_THEME) as unknown as Zoom;
    expect(option.toolbox.feature.dataZoom.yAxisIndex).toBe(yAxisIndex);
    expect(option.dataZoom).toEqual(dataZoom);
    expect(option.toolbox.top).toBeLessThan(0);
    expect(option.toolbox.feature.dataZoom.brushStyle.borderColor).toBe(DEFAULT_CHART_THEME.accent);
  });
});
