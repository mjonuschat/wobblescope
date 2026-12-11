import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { AxesMapAxisRow, AxesMapReportData } from "./axesMapData";
import {
  BLOCK_GAP,
  footerMarkup,
  FOOTER_LINE,
  nestChart,
  PAGE,
  PAGE_BACKGROUND,
  STRIP_FILL,
  STRIP_PADDING,
  STRIP_RADIUS,
  TABLE_CELL_PADDING,
  TABLE_ROW_LINE,
} from "./layout";
import { headerLayout } from "./reportHeader";
import { rule } from "./shaperTable";
import {
  baselineOf,
  coord,
  HEAD_RULE_ALPHA,
  type Measure,
  SVG_NS,
  textElement,
  textLines,
  type TextStyle,
  wrapText,
} from "./svgText";

const LEFT = PAGE.margin.x;
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin.x;

/** The subtitle, the settings grid and the strip labels, all secondary type. */
const SECONDARY: TextStyle = { family: "sans", size: 12, weight: "normal" };
/** "Chip orientation" and "Movement sequence", the report's own section headings. */
const HEADING: TextStyle = { family: "sans", size: 14, weight: "bold" };
/** The detected and configured maps, in the report's own sans, at the size the mock gives them. */
const MAP_VALUE: TextStyle = { family: "sans", size: 16, weight: "bold" };
/** The detection quality word, plain text in the theme's text colour, like belts' mechanical health. */
const QUALITY_VALUE: TextStyle = { family: "sans", size: 12, weight: "bold" };
/** The axis table's cells, including the machine axis and chip axis columns. */
const CELL: TextStyle = { family: "sans", size: 12, weight: "normal" };
/** The axis table's header row: it draws at this size but shares `HEADING`'s line box, so its baseline lines up with "Chip orientation" beside it. */
const TABLE_HEAD: TextStyle = { family: "sans", size: 12, weight: "bold" };

const SECONDARY_LINE = 15;
const HEADING_LINE = 17;
const MAP_VALUE_LINE = 21;

const CHART_GAP = 2;
/** The gap between the orientation view and the axis table, as the mock draws it. */
const BAND_GAP = 30;

const STRIP_GAP = 20;

/** The movement chart's share of the vertical room below the headings; the rest goes to the orientation square. */
const MOVEMENT_SHARE = 0.6;

export interface AxesMapSlots {
  movement: { width: number; height: number };
  /** The orientation view's square side, in points; 0 when there is no rotation to show. */
  orientation: number;
}

/** The movement sequence and the orientation view, each a full `<svg>` string. */
export interface AxesMapCharts {
  movement: string;
  orientation: string | null;
}

interface Placed {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

/** One of the strip's two map entries: its label, its value, and an optional wrapped note. */
function mapEntry(label: string, value: string, note: string | null, width: number, measure: Measure): Placed {
  const labelLines = wrapText(label, width, SECONDARY, measure);
  const valueLines = wrapText(value, width, MAP_VALUE, measure);
  const noteLines = note === null ? [] : wrapText(note, width, SECONDARY, measure);
  const height =
    labelLines.length * SECONDARY_LINE + valueLines.length * MAP_VALUE_LINE + noteLines.length * SECONDARY_LINE;

  return {
    height,
    markup: (x, top, theme) => {
      let markup = textLines(labelLines, x, top, SECONDARY_LINE, SECONDARY, theme.muted);
      let y = top + labelLines.length * SECONDARY_LINE;
      markup += textLines(valueLines, x, y, MAP_VALUE_LINE, MAP_VALUE, theme.text);
      y += valueLines.length * MAP_VALUE_LINE;
      markup += textLines(noteLines, x, y, SECONDARY_LINE, SECONDARY, theme.muted);
      return markup;
    },
  };
}

/** The strip's detection quality entry: its label above the quality word, plain text like belts' mechanical health. */
function qualityEntry(word: string, width: number, measure: Measure): Placed {
  const labelLines = wrapText("Detection quality", width, SECONDARY, measure);
  const height = labelLines.length * SECONDARY_LINE + SECONDARY_LINE;

  return {
    height,
    markup: (x, top, theme) => {
      let markup = textLines(labelLines, x, top, SECONDARY_LINE, SECONDARY, theme.muted);
      const rowTop = top + labelLines.length * SECONDARY_LINE;
      const baseline = baselineOf(rowTop, SECONDARY_LINE, QUALITY_VALUE);
      markup += textElement(word, x, baseline, QUALITY_VALUE, theme.text);
      return markup;
    },
  };
}

/** The result strip: the detected map, the configured map and the detection quality side by side on a tinted band. */
function stripLayout(data: AxesMapReportData, width: number, measure: Measure): Placed {
  const entryWidth = (width - 2 * STRIP_PADDING.x - 2 * STRIP_GAP) / 3;
  const entries = [
    mapEntry("Detected map", data.detected, null, entryWidth, measure),
    mapEntry("Configured map", data.configured.map, data.configured.note, entryWidth, measure),
    qualityEntry(data.quality.word, entryWidth, measure),
  ];
  const height = 2 * STRIP_PADDING.y + Math.max(...entries.map((entry) => entry.height));

  return {
    height,
    markup: (x, top, theme) => {
      let markup =
        `<rect x="${coord(x)}" y="${coord(top)}" width="${coord(width)}" height="${coord(height)}"` +
        ` rx="${STRIP_RADIUS}" fill="${STRIP_FILL}"/>`;
      entries.forEach((entry, index) => {
        const entryX = x + STRIP_PADDING.x + index * (entryWidth + STRIP_GAP);
        markup += entry.markup(entryX, top + STRIP_PADDING.y, theme);
      });
      return markup;
    },
  };
}

interface Table {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

const TABLE_HEADS = ["Machine axis", "Chip axis", "State", "Confidence", "Tilt"] as const;

function rowCells(row: AxesMapAxisRow): string[] {
  return [row.axis, row.chipAxis, row.state, row.confidence, row.tilt];
}

/**
 * The axis table, one row per machine axis: its header row shares `HEADING`'s baseline with the
 * "Chip orientation" heading beside it, so both are drawn at the same `top`.
 */
function axisTableLayout(rows: AxesMapAxisRow[], width: number, measure: Measure): Table {
  const natural = TABLE_HEADS.map(
    (head, column) =>
      Math.max(measure(head, TABLE_HEAD), ...rows.map((row) => measure(rowCells(row)[column], CELL))) +
      2 * TABLE_CELL_PADDING,
  );
  const measured = natural.reduce((sum, w) => sum + w, 0);
  const scale = measured > 0 ? width / measured : 1;
  const widths = natural.map((w) => w * scale);

  const cellMarkup = (x: number, texts: string[], baseline: number, style: TextStyle, fill: string) => {
    let cellX = x;
    return texts
      .map((text, column) => {
        const element = textElement(text, cellX + TABLE_CELL_PADDING, baseline, style, fill);
        cellX += widths[column];
        return element;
      })
      .join("");
  };

  return {
    height: HEADING_LINE + rows.length * TABLE_ROW_LINE,
    markup: (x, top, theme) => {
      // The baseline comes from `HEADING`'s line box, so the row lines up with "Chip orientation"
      // beside it; the header text itself draws at `TABLE_HEAD`'s size.
      let markup = cellMarkup(x, [...TABLE_HEADS], baselineOf(top, HEADING_LINE, HEADING), TABLE_HEAD, theme.muted);
      markup += rule(x, top + HEADING_LINE, width, theme.alpha(theme.text, HEAD_RULE_ALPHA));
      rows.forEach((row, index) => {
        const rowTop = top + HEADING_LINE + index * TABLE_ROW_LINE;
        markup += cellMarkup(x, rowCells(row), baselineOf(rowTop, TABLE_ROW_LINE, CELL), CELL, theme.text);
      });
      return markup;
    },
  };
}

interface Geometry {
  header: { height: number; markup: (x: number, top: number, theme: ChartTheme) => string };
  strip: Placed;
  movementHeadingLines: string[];
  movementHeadingTop: number;
  movementChartTop: number;
  hasOrientation: boolean;
  bandHeadingTop: number;
  squareTop: number;
  tableX: number;
  table: Table;
  slots: AxesMapSlots;
}

/** Where everything on the page goes; `axesMapSlots` and `layoutAxesMapReport` always agree. */
function pageGeometry(data: AxesMapReportData, measure: Measure): Geometry {
  const header = headerLayout({ ...data, explored: false, motors: null }, CONTENT_WIDTH, measure);
  const strip = stripLayout(data, CONTENT_WIDTH, measure);

  const movementHeadingLines = wrapText("Movement sequence", CONTENT_WIDTH, HEADING, measure);
  const movementHeadingTop = PAGE.margin.top + header.height + BLOCK_GAP + strip.height + BLOCK_GAP;
  const movementChartTop = movementHeadingTop + movementHeadingLines.length * HEADING_LINE + CHART_GAP;

  const hasOrientation = data.result.rotation !== null;
  const contentBottom = PAGE.height - PAGE.margin.bottom - FOOTER_LINE - BLOCK_GAP;
  // With an orientation view, the band below the movement chart reserves room for its own heading
  // and the gap before it; the square and the table beside it then share the rest. Without one, the
  // table spans the full width and is the only thing in the band, so its whole height (the header
  // row and the three data rows) must be reserved instead, or its data rows run past `contentBottom`.
  const bandOverhead = BLOCK_GAP + HEADING_LINE + CHART_GAP;
  const fullWidthTable = axisTableLayout(data.rows, CONTENT_WIDTH, measure);
  const reserveBelow = hasOrientation ? bandOverhead : fullWidthTable.height;
  const totalBelow = Math.max(0, contentBottom - movementChartTop - reserveBelow);
  const movementHeight = hasOrientation ? totalBelow * MOVEMENT_SHARE : totalBelow;
  const squareSide = hasOrientation ? totalBelow - movementHeight : 0;

  const bandHeadingTop = movementChartTop + movementHeight + BLOCK_GAP;
  const squareTop = bandHeadingTop + HEADING_LINE + CHART_GAP;

  const tableX = hasOrientation ? LEFT + squareSide + BAND_GAP : LEFT;
  const tableWidth = hasOrientation ? CONTENT_WIDTH - squareSide - BAND_GAP : CONTENT_WIDTH;
  const table = hasOrientation ? axisTableLayout(data.rows, tableWidth, measure) : fullWidthTable;

  return {
    header,
    strip,
    movementHeadingLines,
    movementHeadingTop,
    movementChartTop,
    hasOrientation,
    bandHeadingTop,
    squareTop,
    tableX,
    table,
    slots: {
      movement: { width: CONTENT_WIDTH, height: movementHeight },
      orientation: squareSide,
    },
  };
}

/** The size each chart is rendered at, so it fills its slot exactly. */
export function axesMapSlots(data: AxesMapReportData, measure: Measure): AxesMapSlots {
  return pageGeometry(data, measure).slots;
}

/**
 * `data` and its charts as one A3 landscape page. Pure: the only thing it needs from a browser is
 * `measure`, the width of a piece of text in points.
 */
export function layoutAxesMapReport(
  data: AxesMapReportData,
  charts: AxesMapCharts,
  measure: Measure,
  theme: ChartTheme,
): string {
  const geometry = pageGeometry(data, measure);
  const stripTop = PAGE.margin.top + geometry.header.height + BLOCK_GAP;

  let body = geometry.header.markup(LEFT, PAGE.margin.top, theme);
  body += geometry.strip.markup(LEFT, stripTop, theme);
  body += textLines(
    geometry.movementHeadingLines,
    LEFT,
    geometry.movementHeadingTop,
    HEADING_LINE,
    HEADING,
    theme.text,
  );
  body += nestChart(charts.movement, { x: LEFT, y: geometry.movementChartTop, ...geometry.slots.movement });

  if (geometry.hasOrientation) {
    const side = geometry.slots.orientation;
    const headingLines = wrapText("Chip orientation", side, HEADING, measure);
    body += textLines(headingLines, LEFT, geometry.bandHeadingTop, HEADING_LINE, HEADING, theme.text);
    if (charts.orientation !== null) {
      body += nestChart(charts.orientation, { x: LEFT, y: geometry.squareTop, width: side, height: side });
    }
  }
  body += geometry.table.markup(geometry.tableX, geometry.bandHeadingTop, theme);

  body += footerMarkup(data.footer, theme);

  return (
    `<svg xmlns="${SVG_NS}" width="${PAGE.width}" height="${PAGE.height}"` +
    ` viewBox="0 0 ${PAGE.width} ${PAGE.height}">` +
    `<rect x="0" y="0" width="${PAGE.width}" height="${PAGE.height}" fill="${PAGE_BACKGROUND}"/>${body}</svg>`
  );
}
