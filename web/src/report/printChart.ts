import type { EChartsCoreOption } from "echarts/core";

import { FAMILY_STACKS } from "./svgText";

/**
 * The report's type sizes, in points. A chart is rendered at one pixel per point of the page, so
 * an option's font size is its point size.
 */
export const PRINT_FONT = { secondary: 12, small: 10 } as const;

/**
 * `option` without the parts only a live page can use (toolbox, data zoom, brush, tooltip), in the
 * report's font and with animation off.
 */
export function stripInteraction(option: EChartsCoreOption): Record<string, unknown> {
  const {
    toolbox: _toolbox,
    dataZoom: _dataZoom,
    brush: _brush,
    tooltip: _tooltip,
    ...rest
  } = option as Record<string, unknown>;
  const textStyle = rest.textStyle as Record<string, unknown> | undefined;
  return {
    ...rest,
    animation: false,
    textStyle: { ...textStyle, fontFamily: FAMILY_STACKS.sans, fontSize: PRINT_FONT.secondary },
  };
}

/** `axis` (one axis, or an array of them) with the report's type sizes on its name and its labels. */
export function printAxes<T>(axis: T): T {
  const one = (single: unknown) => {
    const rest = single as Record<string, unknown>;
    return {
      ...rest,
      nameTextStyle: { ...(rest.nameTextStyle as Record<string, unknown> | undefined), fontSize: PRINT_FONT.secondary },
      axisLabel: { ...(rest.axisLabel as Record<string, unknown> | undefined), fontSize: PRINT_FONT.small },
    };
  };
  return (Array.isArray(axis) ? axis.map(one) : one(axis)) as T;
}
