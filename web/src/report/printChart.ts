import type { EChartsCoreOption } from "echarts/core";

import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { FAMILY_STACKS } from "./svgText";

/**
 * The report's type sizes, in points. A chart is rendered at one pixel per point of the page, so
 * an option's font size is its point size.
 */
export const PRINT_FONT = { secondary: 12, small: 10 } as const;

/** A box around a label in chart pixels. */
export interface LabelBox {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/** The average width of a character of the report's label type, as a share of its size. */
export const LABEL_CHARACTER = 0.58;

/** The width `text` draws at `fontSize`, estimated from its character count. */
export function estimateTextWidth(text: string, fontSize: number): number {
  return text.length * fontSize * LABEL_CHARACTER;
}

/** Whether two label boxes touch or overlap. */
export function labelBoxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
}

/**
 * How far each of `count` labels is lifted, in pixels. `order` lists the indices highest-first;
 * every label after the first rises by `step` until its box clears the ones already placed and
 * any `fixed` obstacles (e.g. a watermark) seeded in up front.
 */
export function staggerLifts(
  count: number,
  boxAt: (index: number, lift: number) => LabelBox,
  order: number[],
  step: number,
  fixed: LabelBox[] = [],
): number[] {
  const lifts = new Array<number>(count).fill(0);
  const placed: LabelBox[] = [...fixed];
  for (const index of order) {
    let lift = 0;
    while (placed.some((box) => labelBoxesOverlap(box, boxAt(index, lift)))) lift += step;
    placed.push(boxAt(index, lift));
    lifts[index] = lift;
  }
  return lifts;
}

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

/** ECharts' default legend padding, in pixels all round (`LegendModel.defaultOption`). */
export const LEGEND_PADDING = 5;

/**
 * Height of one legend row at `fontSize`: one text line (its size plus the 2 px ECharts adds for
 * line height) plus the default padding above and below. Used by the belts and vibrations
 * charts, so a badge keeps clear of the legend row the same way on both.
 */
export function legendRowHeight(fontSize: number): number {
  return fontSize + 2 + 2 * LEGEND_PADDING;
}

/** `value` as a plain array: itself if already one, a single-item array if set, else empty. */
export const asArray = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? (value as Record<string, unknown>[]) : value ? [value as Record<string, unknown>] : [];

/** The app's option without its interactive parts, in the report's 10 pt type. */
export function printBase(option: EChartsCoreOption): Record<string, unknown> {
  const stripped = stripInteraction(option);
  const textStyle = stripped.textStyle as Record<string, unknown> | undefined;
  return { ...stripped, textStyle: { ...textStyle, fontSize: PRINT_FONT.small } };
}

/** Every legend as a plain list in the report's type, leaving placement to `extra`. */
export function plainLegends(
  option: Record<string, unknown>,
  theme: ChartTheme,
  extra: Record<string, unknown> = {},
): Record<string, unknown>[] {
  return asArray(option.legend).map((legend) => ({
    ...legend,
    ...extra,
    type: "plain",
    textStyle: { color: theme.text, fontSize: PRINT_FONT.small },
  }));
}

/** `rich` with every style set to the report's small type size. */
export function smallRich(rich: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(rich).map(([key, style]) => [
      key,
      { ...(style as Record<string, unknown>), fontSize: PRINT_FONT.small },
    ]),
  );
}

/** A rich-text label's plain text, e.g. `"{badge|A \u03b1}"` -> `"A \u03b1"`. */
export const plainText = (formatter: string) => formatter.replace(/\{\w+\|/g, "").replace(/\}/g, "");

/** `axis` (one axis, or an array of them) with the report's type sizes on its name and its labels. */
export function printAxes<T>(axis: T, nameSize: number = PRINT_FONT.secondary): T {
  const one = (single: unknown) => {
    const rest = single as Record<string, unknown>;
    return {
      ...rest,
      nameTextStyle: { ...(rest.nameTextStyle as Record<string, unknown> | undefined), fontSize: nameSize },
      axisLabel: { ...(rest.axisLabel as Record<string, unknown> | undefined), fontSize: PRINT_FONT.small },
    };
  };
  return (Array.isArray(axis) ? axis.map(one) : one(axis)) as T;
}
