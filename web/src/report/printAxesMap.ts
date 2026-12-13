import type { EChartsCoreOption } from "echarts/core";

import {
  movementOption,
  movementZones,
  orientationArrows,
  padding,
  type MovementZone,
  type OrientationArrow,
} from "@/pages/session/AxesMapPlot";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { AxesMapReportData } from "./axesMapData";
import {
  estimateTextWidth,
  plainLegends,
  PRINT_FONT,
  printAxes,
  printBase,
  staggerLifts,
  type LabelBox,
} from "./printChart";
import { coord, escapeXml, FAMILY_STACKS, SVG_NS } from "./svgText";

type Obj = Record<string, unknown>;

const SMALL = PRINT_FONT.small;

/** Plot margins of the movement chart, in pixels; the plain legend row sits above them. */
const MOVEMENT_GRID = { top: 44, left: 72, right: 24, bottom: 40 };
/** The peak label's type size, the report's small type rather than `movementOption`'s 11 pt. */
const PEAK_FONT = SMALL;
/** ECharts' default label distance of a markPoint label positioned "top" or "bottom". */
const LABEL_DISTANCE = 5;
/** Half of `movementOption`'s peak marker size (`symbolSize: 9`). */
const SYMBOL_RADIUS = 4.5;
/** How far a lifted peak label rises per step, like the other reports' peak labels. */
const LIFT_STEP = 2;
/** The zone watermark's letter and note type sizes, as `movementOption` sets them. */
const LETTER_FONT = 56;
const NOTE_FONT = 11;
/** A rich-text line's drawn height: its font size plus a small line-height allowance. */
const LETTER_LINE = LETTER_FONT + 4;
const NOTE_LINE = NOTE_FONT + 4;

/** One zone's peak, placed on the joined time axis in chart pixels. */
interface PeakEntry {
  seriesIndex: number;
  pointIndex: number;
  x: number;
  y: number;
  value: number;
  width: number;
}

/**
 * Every zone's peak (if any), in the order `movementOption` builds each series' `markPoint`
 * data: zone order within a series, series in chip-axis order. `pointIndex` matches a peak back
 * to its entry in that series' `markPoint.data`.
 */
function peakEntries(zones: MovementZone[], xOf: (t: number) => number, yOf: (value: number) => number): PeakEntry[] {
  const counters = [0, 0, 0];
  const entries: PeakEntry[] = [];
  for (const zone of zones) {
    if (zone.peak === null) continue;
    const seriesIndex = zone.peak.chipAxis;
    const pointIndex = counters[seriesIndex];
    counters[seriesIndex] += 1;
    entries.push({
      seriesIndex,
      pointIndex,
      x: xOf(zone.peak.time),
      y: yOf(zone.peak.value),
      value: zone.peak.value,
      width: estimateTextWidth(zone.peak.label, PEAK_FONT),
    });
  }
  return entries;
}

/** A peak label's box `lift` pixels further from its marker than it rests by default. */
function peakBox(entry: PeakEntry, lift: number): LabelBox {
  const height = PEAK_FONT + 2;
  const x0 = entry.x - entry.width / 2;
  const x1 = entry.x + entry.width / 2;
  if (entry.value > 0) {
    const y1 = entry.y - SYMBOL_RADIUS - LABEL_DISTANCE - lift;
    return { x0, x1, y0: y1 - height, y1 };
  }
  const y0 = entry.y + SYMBOL_RADIUS + LABEL_DISTANCE + lift;
  return { x0, x1, y0, y1: y0 + height };
}

/**
 * A zone's watermark box: the big axis letter over its confidence or inference note, centred on
 * the zone's span (`markArea`'s "inside" label centres on the whole area, and the area has no
 * `yAxis` bound, so it spans the full plot height).
 */
function watermarkBox(
  zone: MovementZone,
  xOf: (t: number) => number,
  grid: { top: number },
  plotHeight: number,
): LabelBox {
  const noteLines = zone.note.replace(" (", "\n(").split("\n");
  const width = Math.max(
    estimateTextWidth(zone.axis, LETTER_FONT),
    ...noteLines.map((line) => estimateTextWidth(line, NOTE_FONT)),
  );
  const height = LETTER_LINE + noteLines.length * NOTE_LINE;
  const centerX = (xOf(zone.start) + xOf(zone.end)) / 2;
  const centerY = grid.top + plotHeight / 2;
  return { x0: centerX - width / 2, x1: centerX + width / 2, y0: centerY - height / 2, y1: centerY + height / 2 };
}

/**
 * The movement sequence (`movementOption`) in the report's type: a plain legend, 10/12 pt axes,
 * and each zone's peak label lifted clear of the other peaks and of its own zone's watermark
 * letter and note, on a y axis fixed to the data's own range (the app's runtime-computed bounds,
 * done once here instead of left as functions for ECharts to re-evaluate).
 */
/**
 * The movement chart's y range: the velocity curves' extent, padded on both sides the way the
 * live chart pads it (`padding`).
 */
function movementYRange(data: AxesMapReportData): { min: number; max: number } {
  const velocities = data.result.curves.flatMap((curve) => curve.velocity.flat());
  const extentMin = velocities.length > 0 ? Math.min(...velocities) : 0;
  const extentMax = velocities.length > 0 ? Math.max(...velocities) : 0;
  const pad = padding({ min: extentMin, max: extentMax });
  return { min: extentMin - pad, max: extentMax + pad };
}

/**
 * `series`' markPoint labels in the report's type size; a lifted peak (per `entries`/`lifts`,
 * matched back to its point by series and point index) is also offset away from its marker, up
 * for a trough's label and down for a crest's.
 */
function liftedMarkPointLabels(series: Obj[], entries: PeakEntry[], lifts: number[]): Obj[] {
  return series.map((shown, seriesIndex) => {
    const markPoint = shown.markPoint as { data: Obj[] } | undefined;
    if (!markPoint) return shown;
    return {
      ...shown,
      markPoint: {
        ...markPoint,
        data: markPoint.data.map((point, pointIndex) => {
          const entryIndex = entries.findIndex((e) => e.seriesIndex === seriesIndex && e.pointIndex === pointIndex);
          const lift = entryIndex >= 0 ? lifts[entryIndex] : 0;
          const label = point.label as Obj;
          if (lift === 0) return { ...point, label: { ...label, fontSize: PEAK_FONT } };
          const direction = entries[entryIndex].value > 0 ? -1 : 1;
          return { ...point, label: { ...label, fontSize: PEAK_FONT, offset: [0, direction * lift] } };
        }),
      },
    };
  });
}

export function printMovementOption(
  data: AxesMapReportData,
  theme: ChartTheme,
  size: { width: number; height: number },
): EChartsCoreOption {
  const option = printBase(movementOption(data.result, theme));
  const zones = movementZones(data.result);
  const grid = { ...MOVEMENT_GRID };
  const plotWidth = size.width - grid.left - grid.right;
  const plotHeight = size.height - grid.top - grid.bottom;
  const total = zones.length > 0 ? zones[zones.length - 1].end : 0;
  const xOf = (t: number) => (total > 0 ? grid.left + (t / total) * plotWidth : grid.left + plotWidth / 2);

  const { min: yMin, max: yMax } = movementYRange(data);
  const yOf = (value: number) =>
    yMax > yMin ? grid.top + (1 - (value - yMin) / (yMax - yMin)) * plotHeight : grid.top + plotHeight / 2;

  const entries = peakEntries(zones, xOf, yOf);
  const watermarks = zones.map((zone) => watermarkBox(zone, xOf, grid, plotHeight));
  const order = entries
    .map((_, index) => index)
    .sort((a, b) => Math.abs(entries[b].value) - Math.abs(entries[a].value));
  const lifts = staggerLifts(
    entries.length,
    (index, lift) => peakBox(entries[index], lift),
    order,
    LIFT_STEP,
    watermarks,
  );

  const series = liftedMarkPointLabels(option.series as Obj[], entries, lifts);

  return {
    ...option,
    legend: plainLegends(option, theme),
    grid,
    xAxis: printAxes(option.xAxis, PRINT_FONT.secondary),
    yAxis: { ...(printAxes(option.yAxis, PRINT_FONT.secondary) as Obj), min: yMin, max: yMax },
    series,
  };
}

/** The page's orientation view, as a square 3-unit-wide coordinate system centred at the origin. */
const VIEW_SPAN = 3;
/**
 * The arrowhead triangle's reach back from the tip and its half width, as a share of `size`, so
 * the head scales with the view instead of staying a fixed point size. Derived from the page's own
 * marker (`OrientationView`'s `<marker>`: `markerWidth` 5 over a 10-unit `viewBox`, so a 0.5 scale
 * on its chip-axis stroke width of 0.04, over the same 3-unit view span): `length` is the marker's
 * full 10-unit depth and `halfWidth` half its 10-unit span, each times 0.5 * 0.04 / 3.
 */
const ARROW_HEAD_SHARE = { length: 1 / 15, halfWidth: 1 / 30 };

/** The triangular arrowhead at `to`, pointing away from `from`, sized to `head`. */
function arrowHeadPath(
  from: [number, number],
  to: [number, number],
  color: string,
  head: { length: number; halfWidth: number },
): string {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const nx = -uy;
  const ny = ux;
  const backX = to[0] - ux * head.length;
  const backY = to[1] - uy * head.length;
  const p1 = [backX + nx * head.halfWidth, backY + ny * head.halfWidth];
  const p2 = [backX - nx * head.halfWidth, backY - ny * head.halfWidth];
  return `<path d="M${coord(to[0])},${coord(to[1])} L${coord(p1[0])},${coord(p1[1])} L${coord(p2[0])},${coord(p2[1])} z" fill="${color}"/>`;
}

/**
 * `text` centred on (`x`, `y`): `svg2pdf.js` does not follow `dominant-baseline`, so the baseline
 * is nudged down by roughly a third of the type size instead, as `OrientationView` would with it.
 */
function centeredLabel(
  text: string,
  x: number,
  y: number,
  size: number,
  color: string,
  anchor: "middle" | "end",
): string {
  const baseline = y + size * 0.35;
  return (
    `<text x="${coord(x)}" y="${coord(baseline)}" font-family="${escapeXml(FAMILY_STACKS.sans)}"` +
    ` font-size="${coord(size)}" font-weight="bold" fill="${color}" text-anchor="${anchor}">${escapeXml(text)}</text>`
  );
}

/** One arrow (a dashed machine axis or a solid chip axis) drawn at `toPt`'s scale. */
function arrowMarkup(
  arrow: OrientationArrow,
  toPt: (point: readonly [number, number]) => [number, number],
  opts: {
    dashed: boolean;
    strokeWidth: number;
    dash: string;
    fontSize: number;
    anchor: "middle" | "end";
    head: { length: number; halfWidth: number };
  },
): string {
  const origin = toPt([0, 0]);
  const end = toPt(arrow.end);
  const labelAt = toPt(arrow.labelAt);
  const dashAttrs = opts.dashed ? ` stroke-dasharray="${opts.dash}" opacity="0.6"` : "";
  return (
    `<line x1="${coord(origin[0])}" y1="${coord(origin[1])}" x2="${coord(end[0])}" y2="${coord(end[1])}"` +
    ` stroke="${arrow.color}" stroke-width="${coord(opts.strokeWidth)}"${dashAttrs}/>` +
    arrowHeadPath(origin, end, arrow.color, opts.head) +
    centeredLabel(arrow.label, labelAt[0], labelAt[1], opts.fontSize, arrow.color, opts.anchor)
  );
}

/**
 * The orientation view (`orientationArrows`) as a standalone `<svg>` string of `size` points
 * square: the dashed machine axes and the solid, coloured chip axes, at the same end points the
 * page draws, scaled from its 3-unit-wide view to `size`. Null when there is no rotation to show,
 * matching `AxesMapPlot`'s `OrientationView`.
 */
export function orientationSvg(data: AxesMapReportData, theme: ChartTheme, size: number): string | null {
  const arrows = orientationArrows(data.result, theme);
  if (arrows === null) return null;

  const scale = size / VIEW_SPAN;
  const center = size / 2;
  const toPt = ([x, y]: readonly [number, number]): [number, number] => [center + x * scale, center + y * scale];
  const dash = `${coord(0.08 * scale)} ${coord(0.05 * scale)}`;
  const machineFont = Math.max(PRINT_FONT.small, 0.14 * scale);
  const chipFont = Math.max(PRINT_FONT.small, 0.18 * scale);
  const head = { length: ARROW_HEAD_SHARE.length * size, halfWidth: ARROW_HEAD_SHARE.halfWidth * size };

  const machineMarkup = arrows.machine
    .map((arrow) =>
      arrowMarkup(arrow, toPt, {
        dashed: true,
        strokeWidth: 0.03 * scale,
        dash,
        fontSize: machineFont,
        anchor: "middle",
        head,
      }),
    )
    .join("");
  const chipMarkup = arrows.chip
    .map((arrow) =>
      arrowMarkup(arrow, toPt, {
        dashed: false,
        strokeWidth: 0.04 * scale,
        dash: "",
        fontSize: chipFont,
        anchor: "end",
        head,
      }),
    )
    .join("");

  return (
    `<svg xmlns="${SVG_NS}" width="${coord(size)}" height="${coord(size)}" viewBox="0 0 ${coord(size)} ${coord(size)}"` +
    ` role="img" aria-label="Chip orientation">${machineMarkup}${chipMarkup}</svg>`
  );
}
