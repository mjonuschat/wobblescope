import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { EChartsCoreOption } from "echarts/core";

import { psdOption, summedOption } from "@/components/charts/options";
import { CHART_PARTS } from "@/components/charts/register";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { ReportChart } from "./reportData";
import { FAMILY_STACKS } from "./svgText";

echarts.use([SVGRenderer, ...CHART_PARTS]);

/** `option`'s legends, normalised to an array; ECharts accepts either one legend or several. */
function legendsOf(option: EChartsCoreOption): Record<string, unknown>[] {
  const legend = (option as { legend?: unknown }).legend;
  if (legend == null) return [];
  return Array.isArray(legend) ? (legend as Record<string, unknown>[]) : [legend as Record<string, unknown>];
}

/**
 * `chart` as a static SVG string at `size`, in `theme`'s colors: the app's own option for it,
 * with the interactive parts (toolbox, data zoom, brush, tooltip) removed, every legend set to
 * a plain (non-scrolling) list, and animation off.
 */
export function chartSvg(
  chart: ReportChart,
  maxFreq: number,
  theme: ChartTheme,
  size: { width: number; height: number },
): string {
  const option: EChartsCoreOption =
    chart.kind === "chip"
      ? psdOption({ chip: chart.chip, recommendation: chart.recommendation, maxFreq, maxScale: null, theme })
      : summedOption(chart.summed, maxFreq, theme);
  const {
    toolbox: _toolbox,
    dataZoom: _dataZoom,
    brush: _brush,
    tooltip: _tooltip,
    ...rest
  } = option as Record<string, unknown>;
  for (const legend of legendsOf(option)) legend.type = "plain";
  const svgOption: EChartsCoreOption = {
    ...rest,
    animation: false,
    textStyle: { ...(rest.textStyle as Record<string, unknown> | undefined), fontFamily: FAMILY_STACKS.sans },
  };
  const instance = echarts.init(null, null, { renderer: "svg", ssr: true, width: size.width, height: size.height });
  try {
    instance.setOption(svgOption);
    return instance.renderToSVGString();
  } finally {
    instance.dispose();
  }
}
