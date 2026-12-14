import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { headerLayout, type ReportHeader } from "./reportHeader";
import type { ReportData, ReportPick } from "./reportData";
import { shaperTableLayout, type ShaperTable } from "./shaperTable";
import {
  baselineOf,
  coord,
  escapeXml,
  type Measure,
  SVG_NS,
  textElement,
  textLines,
  type TextStyle,
  wrapText,
} from "./svgText";

/** A3 landscape in points, the unit `svg2pdf.js` hands to jsPDF. */
export const PAGE = { width: 1191, height: 842, margin: { x: 24, top: 18, bottom: 12 } } as const;

const LEFT = PAGE.margin.x;
const RIGHT = PAGE.width - PAGE.margin.x;
const CONTENT_WIDTH = RIGHT - LEFT;

const SECONDARY: TextStyle = { family: "sans", size: 12, weight: "normal" };
const PICK: TextStyle = { family: "sans", size: 16, weight: "bold" };
const HEADING: TextStyle = { family: "sans", size: 14, weight: "bold" };
const FOOTER: TextStyle = { family: "sans", size: 10, weight: "normal" };

const SECONDARY_LINE = 15;
const PICK_LINE = 21;
const HEADING_LINE = 17;
export const FOOTER_LINE = 13;

export const BLOCK_GAP = 7;
const COLUMN_GAP = 20;
const CHART_GAP = 2;
const TABLE_GAP = 5;
/** A table's data row, shared by the belts offsets table and the axes map table. */
export const TABLE_ROW_LINE = 16;

export const STRIP_PADDING = { x: 10, y: 5 };
export const STRIP_RADIUS = 3;
export const STRIP_FILL = "rgb(246, 247, 249)";
export const PAGE_BACKGROUND = "rgb(255, 255, 255)";
export const TABLE_CELL_PADDING = 5;

/** The share of a column's chart height the frequency profile gets; the spectrogram gets the rest. */
const PSD_SHARE = 0.6;

export interface ChartSlots {
  psd: { width: number; height: number };
  spectrogram: { width: number; height: number };
}

/** One axis' rendered charts: its frequency profile as SVG, its spectrogram as a PNG data URL. */
export interface ColumnCharts {
  psd: string;
  spectrogram: { href: string } | { error: string } | null;
}

const SVG_OPEN = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b([^>]*)>/;

/**
 * The chart's own `<svg>` re-rooted as a nested one filling `box`. Its body may name the xlink
 * namespace, so the nested element declares both namespaces.
 */
export function nestChart(chart: string, box: { x: number; y: number; width: number; height: number }): string {
  const open = SVG_OPEN.exec(chart);
  if (!open) throw new Error("the chart is not an <svg> element");
  const attributes = open[1];
  const attribute = (name: string) => new RegExp(`\\b${name}="([\\d.]+)"`).exec(attributes)?.[1];
  const declared = /\bviewBox="([^"]*)"/.exec(attributes)?.[1];
  const viewBox = declared ?? `0 0 ${attribute("width") ?? box.width} ${attribute("height") ?? box.height}`;
  const body = chart.slice(open[0].length, chart.lastIndexOf("</svg>"));
  return (
    `<svg x="${coord(box.x)}" y="${coord(box.y)}" width="${coord(box.width)}" height="${coord(box.height)}"` +
    ` viewBox="${escapeXml(viewBox)}" preserveAspectRatio="xMidYMid meet"` +
    ` xmlns="${SVG_NS}" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`
  );
}

interface Strip {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

/** Both axes' picks side by side on a tinted band: the source, the pick, and what it costs. */
function stripLayout(picks: ReportPick[], width: number, measure: Measure): Strip {
  if (picks.length === 0) return { height: 0, markup: () => "" };

  const entryWidth = (width - 2 * STRIP_PADDING.x - (picks.length - 1) * COLUMN_GAP) / picks.length;
  const entries = picks.map((pick) => ({
    context: wrapText(pick.context, entryWidth, SECONDARY, measure),
    pick: pick.pick === null ? [] : wrapText(pick.pick, entryWidth, PICK, measure),
    details: wrapText(pick.details, entryWidth, SECONDARY, measure),
  }));
  const heights = entries.map(
    (entry) =>
      entry.context.length * SECONDARY_LINE + entry.pick.length * PICK_LINE + entry.details.length * SECONDARY_LINE,
  );
  const height = 2 * STRIP_PADDING.y + Math.max(...heights);

  return {
    height,
    markup: (x, top, theme) => {
      let markup =
        `<rect x="${coord(x)}" y="${coord(top)}" width="${coord(width)}" height="${coord(height)}"` +
        ` rx="${STRIP_RADIUS}" fill="${STRIP_FILL}"/>`;
      entries.forEach((entry, index) => {
        const entryX = x + STRIP_PADDING.x + index * (entryWidth + COLUMN_GAP);
        let y = top + STRIP_PADDING.y;
        markup += textLines(entry.context, entryX, y, SECONDARY_LINE, SECONDARY, theme.muted);
        y += entry.context.length * SECONDARY_LINE;
        markup += textLines(entry.pick, entryX, y, PICK_LINE, PICK, theme.text);
        y += entry.pick.length * PICK_LINE;
        markup += textLines(entry.details, entryX, y, SECONDARY_LINE, SECONDARY, theme.text);
      });
      return markup;
    },
  };
}

interface PageGeometry {
  header: ReportHeader;
  strip: Strip;
  headings: string[][];
  tables: ShaperTable[];
  columnWidth: number;
  columnTop: number;
  headingHeight: number;
  slots: ChartSlots;
}

/**
 * Where everything on the page goes. The charts get what the header, the strip, the tables and the
 * footer leave, so `chartSlots` and `layoutReport` always agree on their size.
 */
function pageGeometry(data: ReportData, measure: Measure): PageGeometry {
  const header = headerLayout(data, CONTENT_WIDTH, measure);
  const strip = stripLayout(data.picks, CONTENT_WIDTH, measure);

  const columns = Math.max(1, data.axes.length);
  const columnWidth = (CONTENT_WIDTH - (columns - 1) * COLUMN_GAP) / columns;
  const headings = data.axes.map((axis) => wrapText(axis.heading, columnWidth, HEADING, measure));
  const headingHeight = Math.max(1, ...headings.map((lines) => lines.length)) * HEADING_LINE;
  const tables = data.axes.map((axis) => shaperTableLayout(axis, columnWidth, measure));
  const tableHeight = Math.max(0, ...tables.map((table) => table.height));

  const columnTop = PAGE.margin.top + header.height + BLOCK_GAP + strip.height + BLOCK_GAP;
  const columnBottom = PAGE.height - PAGE.margin.bottom - FOOTER_LINE - BLOCK_GAP;
  const chartHeight = Math.max(0, columnBottom - columnTop - headingHeight - tableHeight - 2 * CHART_GAP - TABLE_GAP);
  const psdHeight = chartHeight * PSD_SHARE;

  return {
    header,
    strip,
    headings,
    tables,
    columnWidth,
    columnTop,
    headingHeight,
    slots: {
      psd: { width: columnWidth, height: psdHeight },
      spectrogram: { width: columnWidth, height: chartHeight - psdHeight },
    },
  };
}

/** The size each axis' charts are rendered at, so they fill their slot exactly. */
export function chartSlots(data: ReportData, measure: Measure): ChartSlots {
  return pageGeometry(data, measure).slots;
}

/** The spectrogram image, or the text of why there is none, in the slot it would have filled. */
function spectrogramMarkup(
  charts: ColumnCharts["spectrogram"],
  box: { x: number; y: number; width: number; height: number },
  measure: Measure,
  theme: ChartTheme,
): string {
  if (charts === null) return "";
  if ("href" in charts) {
    return (
      `<image x="${coord(box.x)}" y="${coord(box.y)}" width="${coord(box.width)}" height="${coord(box.height)}"` +
      ` preserveAspectRatio="none" href="${escapeXml(charts.href)}"/>`
    );
  }
  const lines = wrapText(charts.error, box.width, SECONDARY, measure);
  const top = box.y + Math.max(0, (box.height - lines.length * SECONDARY_LINE) / 2);
  return textLines(lines, box.x, top, SECONDARY_LINE, SECONDARY, theme.muted);
}

/** One axis' column: its heading, its frequency profile over its spectrogram, and its table. */
function columnMarkup(
  geometry: PageGeometry,
  index: number,
  charts: ColumnCharts,
  measure: Measure,
  theme: ChartTheme,
): string {
  const { columnWidth, columnTop, headingHeight, slots } = geometry;
  const x = LEFT + index * (columnWidth + COLUMN_GAP);
  const psdTop = columnTop + headingHeight + CHART_GAP;
  const spectrogramTop = psdTop + slots.psd.height + CHART_GAP;
  const tableTop = spectrogramTop + slots.spectrogram.height + TABLE_GAP;

  return (
    textLines(geometry.headings[index], x, columnTop, HEADING_LINE, HEADING, theme.text) +
    nestChart(charts.psd, { x, y: psdTop, ...slots.psd }) +
    spectrogramMarkup(charts.spectrogram, { x, y: spectrogramTop, ...slots.spectrogram }, measure, theme) +
    geometry.tables[index].markup(x, tableTop, theme)
  );
}

export function footerMarkup(footer: ReportData["footer"], theme: ChartTheme): string {
  const top = PAGE.height - PAGE.margin.bottom - FOOTER_LINE;
  const baseline = baselineOf(top, FOOTER_LINE, FOOTER);
  return (
    textElement(footer.left, LEFT, baseline, FOOTER, theme.muted) +
    textElement(footer.right, RIGHT, baseline, FOOTER, theme.muted, "end")
  );
}

/**
 * `data` and its charts as one A3 landscape page. Pure: the only thing it needs from a browser is
 * `measure`, the width of a piece of text in points. `charts[i]` belongs to `data.axes[i]`.
 */
export function layoutReport(data: ReportData, charts: ColumnCharts[], measure: Measure, theme: ChartTheme): string {
  const geometry = pageGeometry(data, measure);
  const stripTop = PAGE.margin.top + geometry.header.height + BLOCK_GAP;

  let body = geometry.header.markup(LEFT, PAGE.margin.top, theme);
  body += geometry.strip.markup(LEFT, stripTop, theme);
  data.axes.forEach((_, index) => {
    body += columnMarkup(geometry, index, charts[index], measure, theme);
  });
  body += footerMarkup(data.footer, theme);

  return (
    `<svg xmlns="${SVG_NS}" width="${PAGE.width}" height="${PAGE.height}"` +
    ` viewBox="0 0 ${PAGE.width} ${PAGE.height}">` +
    `<rect x="0" y="0" width="${PAGE.width}" height="${PAGE.height}" fill="${PAGE_BACKGROUND}"/>${body}</svg>`
  );
}
