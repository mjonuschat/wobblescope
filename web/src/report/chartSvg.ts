import type { EChartsCoreOption } from "echarts/core";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";

import { CHART_PARTS } from "@/components/charts/register";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { printPsdOption } from "./printPsd";
import type { ReportAxis } from "./reportData";

echarts.use([SVGRenderer, ...CHART_PARTS]);

/** `option` drawn by ECharts' SSR SVG renderer at `size`, as a static SVG string. */
export function svgFromOption(option: EChartsCoreOption, size: { width: number; height: number }): string {
  const instance = echarts.init(null, null, { renderer: "svg", ssr: true, width: size.width, height: size.height });
  try {
    instance.setOption(option);
    return instance.renderToSVGString();
  } finally {
    instance.dispose();
  }
}

/** `axis`' frequency profile as a static SVG string at `size`, in `theme`'s print colours. */
export function chartSvg(axis: ReportAxis, theme: ChartTheme, size: { width: number; height: number }): string {
  return svgFromOption(printPsdOption(axis.chart, axis.pickedShaper, axis.maxFreq, theme, size), size);
}
