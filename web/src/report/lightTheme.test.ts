import { afterEach, describe, expect, it } from "vitest";

import { DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";

import { lightChartTheme } from "./lightTheme";

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

describe("lightChartTheme", () => {
  it("differs from the dark default and is made of rgb() colors", () => {
    const theme = lightChartTheme();
    expect(theme.text).not.toBe(DEFAULT_CHART_THEME.text);
    for (const key of ["text", "muted", "grid", "surface", "accent", "success", "warning", "danger"] as const) {
      expect(theme[key]).toMatch(/^rgb/);
    }
    for (const color of theme.neutral) expect(color).toMatch(/^rgb/);
    for (const color of theme.series) expect(color).toMatch(/^rgb/);
  });

  it("ignores the page's dark class", () => {
    document.documentElement.classList.add("dark");
    expect(lightChartTheme()).toEqual(lightChartTheme());
    document.documentElement.classList.remove("dark");
    const light = lightChartTheme();
    document.documentElement.classList.add("dark");
    expect(lightChartTheme()).toEqual(light);
  });
});
