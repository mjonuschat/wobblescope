import type { EChartsCoreOption } from "echarts/core";

import type { VibrationsResult } from "@/lib/generated/VibrationsResult";

import {
  angularProfilesOption,
  heatmapOption,
  motorProfileOption,
  polarAngleOption,
  polarHeatmapOption,
  speedProfileOption,
} from "@/pages/session/vibrations/vibrationsOptions";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import {
  PRINT_FONT,
  estimateTextWidth,
  labelBoxesOverlap,
  printAxes,
  staggerLifts,
  stripInteraction,
} from "./printChart";
import type { LabelBox } from "./printChart";
import type { VibrationsReportData } from "./vibrationsData";

export type VibrationsChart = "polarAngle" | "speed" | "angular" | "polarHeatmap" | "heatmap" | "motor";

type Obj = Record<string, unknown>;

const SMALL = PRINT_FONT.small;

/** A 10 px badge line draws 12 px high: the speed line sets `lineHeight: 12`, the number line inherits it. */
const BADGE_LINE = SMALL + 2;
/** Gap between the peak marker and its badge: ECharts' default label `distance` of 5 px. */
const LABEL_DISTANCE = 5;
/** Radius of the peak marker the badge sits over (the app option's `symbolSize: 6`). */
const MARKER_RADIUS = 3;
/** How far the badge label sits above its marker (the app option's `offset: [0, -4]`). */
const BADGE_OFFSET = 4;
/**
 * How far the two-line peak badge (badge number over peak speed) reaches above its peak:
 * two text lines, the default label distance, the marker radius and the label offset.
 */
export const SPEED_BADGE_HEIGHT = 2 * BADGE_LINE + LABEL_DISTANCE + MARKER_RADIUS + BADGE_OFFSET;
/** ECharts' default legend padding, in pixels all round (`LegendModel.defaultOption`). */
const LEGEND_PADDING = 5;
/** Height of one legend row: a 10 px text line plus the default padding above and below. */
const LEGEND_ROW = BADGE_LINE + 2 * LEGEND_PADDING;
/** The bottom edge of the speed chart's single legend row: its top (0 in the option) plus one row. */
export const SPEED_LEGEND_BOTTOM = LEGEND_ROW;
/** The gap the tallest peak's badge keeps below the legend row. */
const BADGE_GAP = 4;
/** Plot margins of the speed chart, in pixels; the legend and badges fit above the plot. */
const SPEED_GRID = { top: 44, left: 56, right: 24, bottom: 40 };
/** How far each staggered peak badge rises per step, like the resonance report's labels. */
const SPEED_LIFT_STEP = 2;
/** Horizontal padding inside a peak or zone badge, matching the app's rich badge style. */
const SPEED_BADGE_PADDING = 8;
/** ECharts' default distance between a mark area edge and its inside label. */
const MARK_AREA_DISTANCE = 5;
/** A zone badge is one 10 px line with the badge's vertical padding. */
const ZONE_BADGE_HEIGHT = SMALL + 4;
/** The gap a nudged zone badge keeps below the peak badge it overlapped. */
const ZONE_BADGE_GAP = 4;

/** The app's option without its interactive parts, in the report's 10 pt type. */
function printBase(option: EChartsCoreOption): Obj {
  const stripped = stripInteraction(option);
  const textStyle = stripped.textStyle as Record<string, unknown> | undefined;
  return { ...stripped, textStyle: { ...textStyle, fontSize: SMALL } };
}

const asArray = (value: unknown): Obj[] => (Array.isArray(value) ? (value as Obj[]) : value ? [value as Obj] : []);

/** Every legend as a plain list in the report's type, leaving placement to `extra`. */
function plainLegends(option: Obj, theme: ChartTheme, extra: Obj = {}): Obj[] {
  return asArray(option.legend).map((legend) => ({
    ...legend,
    ...extra,
    type: "plain",
    textStyle: { color: theme.text, fontSize: SMALL },
  }));
}

/** `rich` with every style set to the report's type size. */
function smallRich(rich: Obj): Obj {
  return Object.fromEntries(Object.entries(rich).map(([key, style]) => [key, { ...(style as Obj), fontSize: SMALL }]));
}

/**
 * How wide a peak badge reading `peakNumber` over `speed` draws: the wider of its two lines at
 * the report's label width estimate, plus the app badge's horizontal padding.
 */
export function speedBadgeWidth(peakNumber: number, speed: number): number {
  const lines = [String(peakNumber), String(Number(speed.toFixed(0)))];
  const widest = lines.reduce((a, b) => (a.length >= b.length ? a : b));
  return estimateTextWidth(widest, SMALL) + SPEED_BADGE_PADDING;
}

/**
 * A printed peak badge's box around the point (`x`, `y`): the badge number over the peak speed,
 * `lift` pixels above its resting place and `width` wide. The chart and `speedPeakBadgeBoxes`
 * both draw through here, so the tests measure what is drawn.
 */
function peakBadgeBox(x: number, y: number, lift: number, width: number): LabelBox {
  const top = y - SPEED_BADGE_HEIGHT - lift;
  return { x0: x - width / 2, x1: x + width / 2, y0: top, y1: top + 2 * BADGE_LINE };
}

/** A printed peak badge's box from the option's own axis bounds, grid and label offsets. */
export function speedPeakBadgeBoxes(
  option: Record<string, unknown>,
  result: VibrationsResult,
  size: { width: number; height: number },
): LabelBox[] {
  const { grid, xOf } = speedPlot(option, result.speeds, size);
  const axis = asArray(option.yAxis)[1] as Obj | undefined;
  const min = Number(axis?.min ?? 0);
  const max = Number(axis?.max ?? min + 1);
  const plotHeight = size.height - grid.top - grid.bottom;
  const series = ((option.series as Obj[] | undefined) ?? []).find((shown) => shown.markPoint !== undefined);
  const points = (series?.markPoint as { data?: Obj[] } | undefined)?.data ?? [];
  return points.map((point, index) => {
    const [speed, value] = (point.coord as number[] | undefined) ?? [];
    const x = xOf(speed ?? 0);
    const y = max > min ? grid.top + (1 - ((value ?? min) - min) / (max - min)) * plotHeight : grid.top + plotHeight;
    const width = speedBadgeWidth(index + 1, result.peak_speeds[index] ?? speed ?? 0);
    const offset = (point.label as Obj | undefined)?.offset as number[] | undefined;
    const lift = -(offset?.[1] ?? -BADGE_OFFSET) - BADGE_OFFSET;
    return peakBadgeBox(x, y, lift, width);
  });
}

/**
 * A printed zone badge's box: the zone number centred on its band, hanging from `top` (the band's
 * top edge plus any nudge). The chart's `nudgeZoneBadge` and `speedZoneBadgeBoxes` both draw
 * through here, so the tests measure what is drawn.
 */
function zoneBadgeBox(pair: [Obj, Obj], zone: number, xOf: (speed: number) => number, top: number): LabelBox {
  const [from, to] = pair;
  const center = (xOf(Number(from.xAxis)) + xOf(Number(to.xAxis))) / 2;
  const width = estimateTextWidth(String(zone + 1), SMALL) + SPEED_BADGE_PADDING;
  return { x0: center - width / 2, x1: center + width / 2, y0: top, y1: top + ZONE_BADGE_HEIGHT };
}

/** A printed zone badge's box from the option's own grid, bands and nudge offsets. */
export function speedZoneBadgeBoxes(
  option: Record<string, unknown>,
  result: VibrationsResult,
  size: { width: number; height: number },
): LabelBox[] {
  const { grid, xOf } = speedPlot(option, result.speeds, size);
  const series = ((option.series as Obj[] | undefined) ?? []).find((shown) => shown.markArea !== undefined);
  const pairs = (series?.markArea as { data?: [Obj, Obj][] } | undefined)?.data ?? [];
  return pairs.map((pair, zone) => {
    const nudge = Number((pair[0].label as { offset?: number[] } | undefined)?.offset?.[1] ?? 0);
    return zoneBadgeBox(pair, zone, xOf, grid.top + MARK_AREA_DISTANCE + nudge);
  });
}

/** The speed plot's grid and horizontal mapping from the option's own grid and speeds. */
function speedPlot(
  option: Record<string, unknown>,
  speeds: number[],
  size: { width: number; height: number },
): { grid: { top: number; left: number; right: number; bottom: number }; xOf: (speed: number) => number } {
  const grid = option.grid as { top: number; left: number; right: number; bottom: number };
  const first = speeds[0] ?? 0;
  const span = (speeds[speeds.length - 1] ?? 0) - first;
  const plotWidth = size.width - grid.left - grid.right;
  return {
    grid,
    xOf: (speed: number): number =>
      span > 0 ? grid.left + ((speed - first) / span) * plotWidth : grid.left + plotWidth / 2,
  };
}

/**
 * The zone pair with its badge nudged below any peak badge it would sit on. The badge hangs from
 * the top of its band, so the drop is the deepest overlap plus a small gap.
 */
function nudgeZoneBadge(
  pair: [Obj, Obj],
  zone: number,
  peakBoxes: LabelBox[],
  xOf: (speed: number) => number,
): [Obj, Obj] {
  const [from, to] = pair;
  const badge = zoneBadgeBox(pair, zone, xOf, SPEED_GRID.top + MARK_AREA_DISTANCE);
  const colliding = peakBoxes.filter((peak) => labelBoxesOverlap(peak, badge));
  if (colliding.length === 0) return pair;
  const drop = Math.max(...colliding.map((peak) => peak.y1 - badge.y0)) + ZONE_BADGE_GAP;
  return [{ ...from, label: { offset: [0, drop] } }, to];
}

/**
 * The speed profile with each peak's badge number over the peak's speed, the good zones keeping
 * their numbers, and the legend as a plain list that fits above the plot. Badges of peaks a few
 * mm/s apart are staggered upward like the resonance report's peak labels (highest peak first)
 * until no two touch; the hidden metric axis keeps headroom above the tallest lifted badge so no
 * badge reaches the legend row. A good-zone badge that would sit on a peak badge is nudged down.
 */
function speedChart(data: VibrationsReportData, theme: ChartTheme, size: { width: number; height: number }): Obj {
  const option = printBase(speedProfileOption(data.result, theme));
  const speeds = data.result.speeds;
  const values = data.result.vibration_metric;
  const peaks = data.result.peaks;
  const { xOf } = speedPlot({ grid: SPEED_GRID }, speeds, size);
  const plot = size.height - SPEED_GRID.top - SPEED_GRID.bottom;
  // The axis starts at zero like the app's default scale, so flat metrics hover near the plot
  // top instead of stretching over its full height. `top` above zero always leaves a span.
  const top = values.length > 0 ? Math.max(...values) : 0;
  const floor = values.length > 0 ? Math.min(0, ...values) : 0;
  const boxAt = (index: number, lift: number, yOf: (value: number) => number): LabelBox => {
    const at = peaks[index] ?? 0;
    const width = speedBadgeWidth(index + 1, data.result.peak_speeds[index] ?? 0);
    return peakBadgeBox(xOf(speeds[at] ?? speeds[0] ?? 0), yOf(values[at] ?? floor), lift, width);
  };
  const boundsFor = (headroom: number): { min: number; max: number } => {
    // Pixels the highest point must sit below the plot top so its badge lands a small gap
    // below the legend: badge height plus any stagger lift, minus the room the grid top
    // already leaves past the legend.
    const need = SPEED_BADGE_HEIGHT + headroom - (SPEED_GRID.top - SPEED_LEGEND_BOTTOM) + BADGE_GAP;
    const taken = Math.min(Math.max(need / plot, 0), 0.9);
    return { min: floor, max: floor + (top - floor) / (1 - taken) };
  };
  // The loop settles once the headroom stops growing the lifts.
  let lifts: number[] = peaks.map(() => 0);
  let bounds = { min: floor, max: top > floor ? top : floor + 1 };
  let yOf = (_value: number): number => SPEED_GRID.top + plot;
  if (values.length > 0 && top > 0 && plot > 0) {
    let extra = 0;
    for (let round = 0; round < 5; round += 1) {
      bounds = boundsFor(extra);
      const { min, max } = bounds;
      yOf = (value: number): number => SPEED_GRID.top + (1 - (value - min) / (max - min)) * plot;
      const highestFirst = peaks
        .map((_, index) => index)
        .sort((a, b) => (values[peaks[b]] ?? 0) - (values[peaks[a]] ?? 0));
      lifts = staggerLifts(peaks.length, (index, lift) => boxAt(index, lift, yOf), highestFirst, SPEED_LIFT_STEP);
      const highest = Math.max(0, ...lifts);
      if (highest === extra) break;
      extra = highest;
    }
  }
  const peakBoxes = lifts.map((lift, index) => boxAt(index, lift, yOf));
  const series = (option.series as Obj[]).map((shown) => {
    let next = { ...shown };
    const markPoint = next.markPoint as { data: Obj[] } | undefined;
    if (markPoint) {
      next = {
        ...next,
        markPoint: {
          ...markPoint,
          data: markPoint.data.map((point, index) => {
            const label = point.label as Obj;
            const rich = label.rich as Obj;
            return {
              ...point,
              label: {
                ...label,
                formatter: `{index|${index + 1}}\n{v|${Number(data.result.peak_speeds[index].toFixed(0))}}`,
                fontSize: SMALL,
                offset: [0, -BADGE_OFFSET - lifts[index]],
                rich: {
                  ...rich,
                  index: { ...((rich.index as Obj | undefined) ?? {}), fontSize: SMALL },
                  v: { color: theme.text, fontSize: SMALL, lineHeight: 12 },
                },
              },
            };
          }),
        },
      };
    }
    const markArea = next.markArea as { data: [Obj, Obj][]; label?: Obj } | undefined;
    if (markArea) {
      const label = (markArea.label ?? {}) as Obj;
      next = {
        ...next,
        markArea: {
          ...markArea,
          label: {
            ...label,
            fontSize: SMALL,
            rich: smallRich((label.rich ?? {}) as Obj),
          },
          data: markArea.data.map((pair, zone) => nudgeZoneBadge(pair, zone, peakBoxes, xOf)),
        },
      };
    }
    return next;
  });
  const printedYAxis = printAxes(option.yAxis, PRINT_FONT.small);
  const yAxis = (Array.isArray(printedYAxis) ? printedYAxis : [printedYAxis]) as Obj[];
  if (values.length > 0 && top > 0 && yAxis.length > 1 && plot > 0) {
    yAxis[1] = { ...yAxis[1], min: bounds.min, max: bounds.max };
  }
  return {
    ...option,
    legend: plainLegends(option, theme, { itemWidth: 24, itemHeight: 8 }),
    grid: { ...SPEED_GRID },
    xAxis: printAxes(option.xAxis, PRINT_FONT.small),
    yAxis,
    series,
  };
}

/** The speed chart's plot margins, shared by the angular chart whose legend row sits above the plot. */
export const ANGULAR_GRID = SPEED_GRID;
const ANGULAR_LEGEND_TOP = 0;
const ANGULAR_ITEM_WIDTH = 24;
const ANGULAR_ITEM_HEIGHT = 8;
const ANGULAR_ITEM_GAP = 12;
/** Gap between a legend sample and its text, as ECharts lays legend items out. */
const ANGULAR_TEXT_GAP = 5;
/** ECharts' default gap between an axis line and its end name. */
export const AXIS_NAME_GAP = 15;

/** The angular legend's box from the option's own legend geometry, centred on the chart. */
export function angularLegendBox(option: Record<string, unknown>, size: { width: number; height: number }): LabelBox {
  const legend = asArray(option.legend)[0] ?? {};
  const names = ((legend.data as unknown[] | undefined) ?? []).map(String);
  const itemWidth = Number(legend.itemWidth ?? 0);
  const itemGap = Number(legend.itemGap ?? 0);
  const items = names.map((name) => itemWidth + ANGULAR_TEXT_GAP + estimateTextWidth(name, SMALL));
  const width = items.reduce((sum, item) => sum + item, 0) + itemGap * Math.max(0, names.length - 1);
  const height = Math.max(Number(legend.itemHeight ?? 0), SMALL + 2);
  const top = Number(legend.top ?? 0);
  return { x0: (size.width - width) / 2, x1: (size.width + width) / 2, y0: top, y1: top + height };
}

/**
 * The angular y axis name's box from the option's own grid and axis name: ECharts centres the
 * name on the axis line, one gap above the plot.
 */
export function angularAxisNameBox(option: Record<string, unknown>): LabelBox {
  const grid = option.grid as { left: number; top: number };
  const yAxis = asArray(option.yAxis)[0] ?? {};
  const width = estimateTextWidth(String(yAxis.name ?? ""), SMALL);
  const middle = Number(grid.top) - AXIS_NAME_GAP;
  return {
    x0: Number(grid.left) - width / 2,
    x1: Number(grid.left) + width / 2,
    y0: middle - SMALL / 2,
    y1: middle + SMALL / 2,
  };
}

/**
 * The angular profiles of the four main angles alone, in one plain legend row. The tier rows and
 * their `selected` map stay on the page; the report draws the majors only.
 */
function angularChart(data: VibrationsReportData, theme: ChartTheme): Obj {
  const option = printBase(angularProfilesOption(data.result, data.kinematics, theme, []));
  const all = option.series as Obj[];
  const names = new Set((asArray(option.legend)[0].data as string[]) ?? []);
  const series = all.filter((shown) => names.has(String(shown.name)));
  const color = (option.color as unknown[]).filter((_, index) => names.has(String(all[index].name)));
  return {
    ...option,
    color,
    series,
    legend: [
      {
        type: "plain",
        data: [...names],
        top: ANGULAR_LEGEND_TOP,
        left: "center",
        itemWidth: ANGULAR_ITEM_WIDTH,
        itemHeight: ANGULAR_ITEM_HEIGHT,
        itemGap: ANGULAR_ITEM_GAP,
        textStyle: { color: theme.text, fontSize: SMALL },
      },
    ],
    grid: { ...ANGULAR_GRID },
    xAxis: printAxes(option.xAxis, PRINT_FONT.small),
    yAxis: printAxes(option.yAxis, PRINT_FONT.small),
    // Without the tier rows there is nothing left to switch on or off.
    selected: undefined,
  };
}

/**
 * The heatmap with each peak as a white dashed line carrying its badge number alone at the top,
 * and the narrow colour bar clear of the speed axis name.
 */
function heatmapChart(data: VibrationsReportData, theme: ChartTheme): Obj {
  const option = printBase(heatmapOption(data.result, theme));
  const series = (option.series as Obj[]).map((shown) => {
    const markLine = shown.markLine as { data: Obj[] } | undefined;
    if (!markLine) return shown;
    return {
      ...shown,
      markLine: {
        ...markLine,
        data: markLine.data.map((line, index) => ({
          xAxis: line.xAxis,
          lineStyle: { color: "#ffffff", type: "dashed", width: 1, opacity: 0.85 },
          label: {
            formatter: `{index|${index + 1}}`,
            position: "end",
            distance: 2,
            fontSize: SMALL,
            rich: {
              index: {
                backgroundColor: theme.accent,
                color: "#ffffff",
                fontWeight: "bold",
                fontSize: SMALL,
                width: 16,
                align: "center",
                padding: [1, 3],
                borderRadius: 3,
              },
            },
          },
        })),
      },
    };
  });
  const visualMap = option.visualMap as Obj;
  return {
    ...option,
    series,
    visualMap: {
      ...visualMap,
      right: 2,
      top: "middle",
      itemHeight: 110,
      itemWidth: 10,
      textStyle: { color: theme.text, fontSize: SMALL },
    },
    grid: { top: 22, left: 52, right: 64, bottom: 44 },
    xAxis: printAxes(option.xAxis, PRINT_FONT.small),
    yAxis: printAxes(option.yAxis, PRINT_FONT.small),
  };
}

/** The strip under the polar heatmap's circle, holding the radius unit and the colour bar. */
const BAR_AREA = 52;
/** The circle keeps 20 pt on each side; above it room for its angle labels, below for those labels and the radius title. */
const SIDE_ROOM = 40;
const TOP_ROOM = 24;
const BOTTOM_ROOM = BAR_AREA + 28;

type ScaleRenderItem = (
  params: { dataIndex: number },
  api: { coord: (value: number[]) => number[] },
) => { children: Obj[] };

/** A polar scale with only every second ring labelled, so neighbouring labels never touch. */
function thinScaleLabels(shown: Obj): Obj {
  const render = shown.renderItem as ScaleRenderItem;
  return {
    ...shown,
    renderItem: (params: { dataIndex: number }, api: { coord: (value: number[]) => number[] }) => {
      const group = render(params, api);
      // Ring labels alternate sides and neighbours would touch, so only every second ring is labelled.
      let seen = 0;
      group.children = group.children.filter((child) => {
        if (child.type !== "text") return true;
        seen += 1;
        return seen % 2 === 0;
      });
      for (const child of group.children) {
        if (child.type === "text") (child.style as Obj).fontSize = SMALL;
      }
      return group;
    },
  };
}

/**
 * The polar heatmap with the circle as large as the cell allows, the colour bar horizontal under
 * it, the angle labels every 30 degrees (the scale series still draws the 15 degree spokes), and
 * every second ring of the speed scale labelled.
 */
function polarHeatmapChart(
  data: VibrationsReportData,
  theme: ChartTheme,
  size: { width: number; height: number },
): Obj {
  const option = printBase(polarHeatmapOption(data.result, theme));
  const radius = Math.max(0, Math.min((size.width - SIDE_ROOM) / 2, (size.height - TOP_ROOM - BOTTOM_ROOM) / 2));
  const series = (option.series as Obj[]).map((shown) => (shown.name === "Scale" ? thinScaleLabels(shown) : shown));
  const visualMap = option.visualMap as Obj;
  const title = option.title as Obj;
  const angleAxis = printAxes(option.angleAxis, PRINT_FONT.small) as Obj;
  return {
    ...option,
    series,
    title: {
      ...title,
      left: "center",
      bottom: BAR_AREA - 4,
      textStyle: { color: theme.muted, fontSize: SMALL, fontWeight: 400 },
    },
    visualMap: {
      ...visualMap,
      orient: "horizontal",
      left: "center",
      top: undefined,
      right: undefined,
      bottom: 14,
      itemWidth: 9,
      itemHeight: 110,
      textStyle: { color: theme.text, fontSize: SMALL },
    },
    polar: { radius, center: [size.width / 2, TOP_ROOM + radius] },
    angleAxis: { ...angleAxis, interval: 30 },
    radiusAxis: printAxes(option.radiusAxis, PRINT_FONT.small),
  };
}

/**
 * The polar angle profile without its symmetry title: the report's heading above the chart
 * already shows the symmetry value. The ring labels crowd the angle labels on the small cell,
 * so like the polar heatmap the report labels every second ring and every 30 degrees; the scale
 * still draws the 15 degree spokes.
 */
function polarAngleChart(data: VibrationsReportData, theme: ChartTheme): Obj {
  const { title: _title, ...option } = printBase(polarAngleOption(data.result, theme));
  const angleAxis = printAxes(option.angleAxis, PRINT_FONT.small) as Obj;
  return {
    ...option,
    angleAxis: option.angleAxis ? { ...angleAxis, interval: 30 } : undefined,
    radiusAxis: option.radiusAxis ? printAxes(option.radiusAxis, PRINT_FONT.small) : undefined,
    series: (option.series as Obj[]).map((shown) => (shown.name === "Scale" ? thinScaleLabels(shown) : shown)),
  };
}

/** Where a polar circle draws in chart pixels. */
export interface PolarGeometry {
  cx: number;
  cy: number;
  r: number;
}

const percentOf = (value: unknown, total: number): number =>
  typeof value === "string" && value.endsWith("%") ? (Number.parseFloat(value) / 100) * total : Number(value);

/**
 * The polar circle's centre and radius in chart pixels, resolving the option's percentages the
 * way ECharts does: the centre on the chart size, the radius on half its smaller side.
 */
export function polarGeometry(polar: unknown, size: { width: number; height: number }): PolarGeometry {
  const { radius, center } = (polar ?? {}) as { radius?: unknown; center?: unknown };
  const [rawX, rawY] = (Array.isArray(center) ? center : []) as unknown[];
  return {
    cx: rawX === undefined ? size.width / 2 : percentOf(rawX, size.width),
    cy: rawY === undefined ? size.height / 2 : percentOf(rawY, size.height),
    r: radius === undefined ? 0 : percentOf(radius, Math.min(size.width, size.height) / 2),
  };
}

/** How far outside the circle the angle labels sit. */
const ANGLE_LABEL_GAP = 12;

/**
 * Every label of a polar chart: the angle labels around the circle and the ring labels along the
 * diagonal scale, as boxes in chart pixels from the option's own polar geometry, angle interval
 * and scale series.
 */
export function polarLabelBoxes(option: Record<string, unknown>, size: { width: number; height: number }): LabelBox[] {
  const { cx, cy, r } = polarGeometry(option.polar, size);
  const max = Number((option.radiusAxis as Obj | undefined)?.max ?? 0);
  const boxes: LabelBox[] = [];
  const interval = Number((option.angleAxis as Obj | undefined)?.interval ?? 0);
  const steps = interval > 0 ? Math.floor(360 / interval) : 0;
  for (let step = 0; step < steps; step += 1) {
    const radians = (step * interval * Math.PI) / 180;
    const x = cx + (r + ANGLE_LABEL_GAP) * Math.cos(radians);
    const y = cy - (r + ANGLE_LABEL_GAP) * Math.sin(radians);
    const width = estimateTextWidth(`${step * interval}°`, SMALL);
    boxes.push({ x0: x - width / 2, x1: x + width / 2, y0: y - SMALL / 2, y1: y + SMALL / 2 });
  }
  const scale = ((option.series as Obj[] | undefined) ?? []).find((shown) => shown.name === "Scale");
  const render = scale?.renderItem as ScaleRenderItem | undefined;
  if (render && max !== 0) {
    const group = render(
      { dataIndex: 0 },
      {
        coord: ([value, angle]) => {
          const radians = (angle * Math.PI) / 180;
          const reach = (value / max) * r;
          return [cx + reach * Math.cos(radians), cy - reach * Math.sin(radians)];
        },
      },
    );
    for (const child of group.children ?? []) {
      if (child.type !== "text") continue;
      const style = child.style as { text?: unknown; x?: unknown; y?: unknown };
      const width = estimateTextWidth(String(style.text ?? ""), SMALL);
      const x = Number(style.x ?? 0);
      const y = Number(style.y ?? 0);
      boxes.push({ x0: x - width / 2, x1: x + width / 2, y0: y - SMALL / 2, y1: y + SMALL / 2 });
    }
  }
  return boxes;
}

/** The motor profile with tiny legend samples, so the two dashed directions stay readable. */
function motorChart(data: VibrationsReportData, theme: ChartTheme): Obj {
  const motor = data.result.motor;
  if (motor === null) {
    throw new Error("printVibrationsOption: no motor profile to draw; the caller draws motorNote instead");
  }
  const option = printBase(motorProfileOption(motor, data.maxFreq, data.kinematics, theme));
  const series = (option.series as Obj[]).map((shown) => {
    const markPoint = shown.markPoint as { data: Obj[] } | undefined;
    if (!markPoint) return shown;
    return {
      ...shown,
      markPoint: {
        ...markPoint,
        data: markPoint.data.map((point) => {
          const label = point.label as Obj;
          const rich = label.rich as Obj;
          return {
            ...point,
            label: {
              ...label,
              fontSize: SMALL,
              rich: smallRich(rich),
            },
          };
        }),
      },
    };
  });
  return {
    ...option,
    legend: plainLegends(option, theme, { itemWidth: 8, itemHeight: 8 }),
    xAxis: printAxes(option.xAxis, PRINT_FONT.small),
    yAxis: printAxes(option.yAxis, PRINT_FONT.small),
    series,
  };
}

/**
 * The app's chart option for `chart`, styled for the report at `size` points (one chart pixel per
 * point). `"motor"` with `data.result.motor === null` is not a valid call: the caller draws
 * `data.motorNote` instead of a chart.
 */
export function printVibrationsOption(
  chart: VibrationsChart,
  data: VibrationsReportData,
  theme: ChartTheme,
  size: { width: number; height: number },
): EChartsCoreOption {
  switch (chart) {
    case "polarAngle":
      return polarAngleChart(data, theme) as EChartsCoreOption;
    case "speed":
      return speedChart(data, theme, size) as EChartsCoreOption;
    case "angular":
      return angularChart(data, theme) as EChartsCoreOption;
    case "polarHeatmap":
      return polarHeatmapChart(data, theme, size) as EChartsCoreOption;
    case "heatmap":
      return heatmapChart(data, theme) as EChartsCoreOption;
    case "motor":
      return motorChart(data, theme) as EChartsCoreOption;
  }
}
