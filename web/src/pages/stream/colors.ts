import { type ChartTheme, DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";

/** The colour of the chip at `index`, the same everywhere on the page. */
export function chipColor(index: number, theme: ChartTheme = DEFAULT_CHART_THEME): string {
  const { series } = theme;
  return series[((index % series.length) + series.length) % series.length];
}

/**
 * The colors of the chip axes x, y and z: violet, the accent and magenta, the hues of Shake&Tune's purple,
 * orange and pink, taken from the theme so each reads on a light and a dark surface.
 */
export const chipAxisColors = (theme: ChartTheme): readonly [string, string, string] => [
  theme.series[0],
  theme.accent,
  theme.series[2],
];
