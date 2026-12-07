import type { EChartsCoreOption } from "echarts/core";

import { spectrogramOption } from "@/components/charts/spectrogramOptions";
import type { PsdPeaks } from "@/lib/generated/PsdPeaks";
import type { Spectrogram } from "@/lib/generated/Spectrogram";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { PRINT_FONT, printAxes, stripInteraction } from "./printChart";

type Obj = Record<string, unknown>;

/** The plot's margins in the chart's pixels; the peak labels stay on their lines, so the top is tight. */
const GRID = { top: 30, bottom: 36 };

/**
 * The time-frequency map of `spectrogram` styled for print: the app's own option with each peak
 * line carrying its badge number alone (the frequencies are on the profile above) and the colour
 * scale as a plain legend.
 */
export function printSpectrogramOption(
  spectrogram: Spectrogram,
  peaks: PsdPeaks | null,
  maxFreq: number,
  theme: ChartTheme,
): EChartsCoreOption {
  const option = stripInteraction(spectrogramOption(spectrogram, peaks, maxFreq, theme));
  const series = (option.series as Obj[]).map((s) => ({ ...s }));
  const markLine = series[0]?.markLine as { data: Obj[] } | undefined;
  if (markLine) {
    markLine.data = markLine.data.map((line, index) => {
      const label = line.label as Obj;
      const rich = (label.rich as Obj).index as Obj;
      return {
        ...line,
        label: {
          ...label,
          formatter: `{index|${index + 1}}`,
          offset: [(label.offset as number[])[0], 0],
          rich: { index: { ...rich, fontSize: PRINT_FONT.small } },
        },
      };
    });
  }
  return {
    ...option,
    grid: { ...(option.grid as Obj), ...GRID },
    visualMap: {
      ...(option.visualMap as Obj),
      calculable: false,
      textStyle: { color: theme.text, fontSize: PRINT_FONT.small },
    },
    xAxis: printAxes(option.xAxis),
    yAxis: printAxes(option.yAxis),
    series,
  };
}
