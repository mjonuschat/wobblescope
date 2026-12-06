import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { ReportAxis, ReportData, ReportField, ShaperRow } from "./reportData";
import { coord, escapeXml, type Measure, textElement, type TextStyle, wrapText } from "./svgText";

/** A4 portrait in points, the unit `svg2pdf.js` hands to jsPDF. */
export const PAGE = { width: 595, height: 842, margin: 36 } as const;

const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;
const LEFT = PAGE.margin;
const RIGHT = PAGE.width - PAGE.margin;

export interface ReportLayout {
  /** One A4 page each, in order, for the PDF. */
  pages: string[];
  /** The same content as one tall image, for the PNG. */
  image: { svg: string; width: number; height: number };
}

const TITLE: TextStyle = { family: "sans", size: 18, weight: "bold" };
const SUBTITLE: TextStyle = { family: "sans", size: 10, weight: "normal" };
const HEADING: TextStyle = { family: "sans", size: 11, weight: "bold" };
const AXIS_TITLE: TextStyle = { family: "sans", size: 12, weight: "bold" };
/** Labels, values and table cells; what tells them apart is their fill and their column. */
const BODY: TextStyle = { family: "sans", size: 9, weight: "normal" };
const COLUMN_HEAD: TextStyle = { family: "sans", size: 9, weight: "bold" };
const MONO: TextStyle = { family: "mono", size: 8, weight: "normal" };
const FOOTER: TextStyle = { family: "sans", size: 8, weight: "normal" };

const TITLE_LINE = 23;
const SUBTITLE_LINE = 14;
const HEADING_LINE = 18;
const AXIS_TITLE_LINE = 17;
const FIELD_LINE = 12;
const ROW_LINE = 14;
const MONO_LINE = 11;
const FOOTER_LINE = 11;

const BLOCK_GAP = 14;
const COLUMN_GAP = 20;
const CELL_PADDING = 7;
const BOX_PADDING = 8;
const CHART_GAP = 6;
const PAGE_BACKGROUND = "rgb(255, 255, 255)";

const SUBTITLE_TEXT = "Resonance analysis";
const TABLE_HEADS = ["Shaper", "Frequency", "Vibrations", "Smoothing", "Max accel"] as const;

/** A piece of the report that is laid out as a whole. Only the config block can be split. */
interface Block {
  height: number;
  render: (top: number) => string;
  /** The block cut so its first part is at most `available` high, or null when it cannot be cut. */
  split?: (available: number) => [Block, Block] | null;
}

/** Where a line of `style` sits in a box of `lineHeight`, leaving room for the descenders. */
function baselineOf(top: number, lineHeight: number, style: TextStyle): number {
  return top + lineHeight - style.size * 0.3;
}

function lines(texts: string[], x: number, top: number, lineHeight: number, style: TextStyle, fill: string): string {
  return texts
    .map((text, i) => textElement(text, x, baselineOf(top + i * lineHeight, lineHeight, style), style, fill))
    .join("");
}

function rule(top: number, theme: ChartTheme): string {
  return `<line x1="${coord(LEFT)}" y1="${coord(top)}" x2="${coord(RIGHT)}" y2="${coord(top)}" stroke="${theme.grid}" stroke-width="0.5"/>`;
}

const SVG_OPEN = /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b([^>]*)>/;

/**
 * The chart's own `<svg>` re-rooted as a nested one `width` wide, keeping its aspect ratio, to be
 * placed at a `top` the caller knows later. Its body may name the xlink namespace, so the nested
 * element declares both namespaces.
 */
function nestChart(chart: string, width: number): { markup: (top: number) => string; height: number } {
  const open = SVG_OPEN.exec(chart);
  if (!open) throw new Error("the chart is not an <svg> element");
  const attributes = open[1];
  const attribute = (name: string) => new RegExp(`\\b${name}="([\\d.]+)"`).exec(attributes)?.[1];
  const declared = /\bviewBox="([^"]*)"/.exec(attributes)?.[1];
  const box = declared?.trim().split(/\s+/).map(Number);
  const naturalWidth = Number(attribute("width") ?? box?.[2] ?? width);
  const naturalHeight = Number(attribute("height") ?? box?.[3] ?? 0);
  const viewBox = declared ?? `0 0 ${coord(naturalWidth)} ${coord(naturalHeight)}`;
  const body = chart.slice(open[0].length, chart.lastIndexOf("</svg>"));
  const height = naturalWidth > 0 ? (naturalHeight * width) / naturalWidth : 0;
  const markup = (top: number) =>
    `<svg x="${coord(LEFT)}" y="${coord(top)}" width="${coord(width)}" height="${coord(height)}"` +
    ` viewBox="${escapeXml(viewBox)}" preserveAspectRatio="xMidYMid meet"` +
    ` xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${body}</svg>`;
  return { markup, height };
}

function titleBlock(data: ReportData, measure: Measure, theme: ChartTheme): Block {
  const title = wrapText(data.title, CONTENT_WIDTH, TITLE, measure);
  const height = title.length * TITLE_LINE + SUBTITLE_LINE;
  return {
    height: height + BLOCK_GAP,
    render: (top) =>
      lines(title, LEFT, top, TITLE_LINE, TITLE, theme.text) +
      lines([SUBTITLE_TEXT], LEFT, top + title.length * TITLE_LINE, SUBTITLE_LINE, SUBTITLE, theme.muted),
  };
}

/** Label and value pairs, in one or two columns, each value wrapped inside its column. */
function fieldsBlock(
  heading: string | null,
  fields: ReportField[],
  columns: 1 | 2,
  measure: Measure,
  theme: ChartTheme,
): Block {
  const columnWidth = columns === 2 ? (CONTENT_WIDTH - COLUMN_GAP) / 2 : CONTENT_WIDTH;
  const labelWidth = columns === 2 ? 104 : 150;
  const valueWidth = columnWidth - labelWidth;
  const entries = fields.map((field) => ({
    label: wrapText(field.label, labelWidth - CELL_PADDING, BODY, measure),
    value: wrapText(field.value, valueWidth, BODY, measure),
  }));

  const rows: (typeof entries)[] = [];
  for (let i = 0; i < entries.length; i += columns) rows.push(entries.slice(i, i + columns));
  const rowHeights = rows.map(
    (row) => Math.max(...row.map((entry) => Math.max(entry.label.length, entry.value.length))) * FIELD_LINE,
  );
  const headingHeight = heading === null ? 0 : HEADING_LINE;

  return {
    height: headingHeight + rowHeights.reduce((sum, height) => sum + height, 0) + BLOCK_GAP,
    render: (top) => {
      let markup = heading === null ? "" : lines([heading], LEFT, top, HEADING_LINE, HEADING, theme.text);
      let y = top + headingHeight;
      rows.forEach((row, index) => {
        row.forEach((entry, column) => {
          const x = LEFT + column * (columnWidth + COLUMN_GAP);
          markup += lines(entry.label, x, y, FIELD_LINE, BODY, theme.muted);
          markup += lines(entry.value, x + labelWidth, y, FIELD_LINE, BODY, theme.text);
        });
        y += rowHeights[index];
      });
      return markup;
    },
  };
}

function cellsOf(row: ShaperRow): string[] {
  return [row.name, row.freq, row.vibrations, row.smoothing, row.maxAccel];
}

/** The shaper table: a head row above the rows, the picked one banded, the unfitted ones muted. */
function tableMarkup(rows: ShaperRow[], top: number, measure: Measure, theme: ChartTheme): string {
  const widths = TABLE_HEADS.map(
    (head, column) =>
      Math.max(measure(head, COLUMN_HEAD), ...rows.map((row) => measure(cellsOf(row)[column], BODY))) +
      2 * CELL_PADDING,
  );
  const natural = widths.reduce((sum, width) => sum + width, 0);
  if (natural < CONTENT_WIDTH) widths[0] += CONTENT_WIDTH - natural;

  const cellMarkup = (texts: string[], y: number, style: TextStyle, fill: string) => {
    let x = LEFT;
    return texts
      .map((text, column) => {
        const width = widths[column];
        const element =
          column === 0
            ? textElement(text, x + CELL_PADDING, y, style, fill)
            : textElement(text, x + width - CELL_PADDING, y, style, fill, "end");
        x += width;
        return element;
      })
      .join("");
  };

  let markup = cellMarkup([...TABLE_HEADS], baselineOf(top, ROW_LINE, COLUMN_HEAD), COLUMN_HEAD, theme.muted);
  markup += rule(top + ROW_LINE, theme);
  rows.forEach((row, index) => {
    const rowTop = top + (index + 1) * ROW_LINE;
    if (row.picked) {
      markup +=
        `<rect x="${coord(LEFT)}" y="${coord(rowTop)}" width="${coord(CONTENT_WIDTH)}"` +
        ` height="${coord(ROW_LINE)}" fill="${theme.alpha(theme.accent, 0.16)}"/>`;
    }
    const fill = row.unfitted ? theme.muted : theme.text;
    markup += cellMarkup(cellsOf(row), baselineOf(rowTop, ROW_LINE, BODY), BODY, fill);
  });
  return markup;
}

function axisBlock(axis: ReportAxis, chart: string, measure: Measure, theme: ChartTheme): Block {
  const title = wrapText(axis.title, CONTENT_WIDTH, AXIS_TITLE, measure);
  const titleHeight = title.length * AXIS_TITLE_LINE;
  const { markup: chartMarkup, height: chartHeight } = nestChart(chart, CONTENT_WIDTH);
  const note = axis.note === null ? [] : wrapText(axis.note, CONTENT_WIDTH, BODY, measure);
  const tableHeight = axis.rows.length === 0 ? note.length * FIELD_LINE : (axis.rows.length + 1) * ROW_LINE;

  return {
    height: titleHeight + chartHeight + CHART_GAP + tableHeight + BLOCK_GAP,
    render: (top) => {
      const chartTop = top + titleHeight;
      const tableTop = chartTop + chartHeight + CHART_GAP;
      return (
        lines(title, LEFT, top, AXIS_TITLE_LINE, AXIS_TITLE, theme.text) +
        chartMarkup(chartTop) +
        (axis.rows.length === 0
          ? lines(note, LEFT, tableTop, FIELD_LINE, BODY, theme.muted)
          : tableMarkup(axis.rows, tableTop, measure, theme))
      );
    },
  };
}

/** The Klipper lines, monospaced on a grey box. The only block that may break between pages. */
function configBlock(configLines: string[], heading: boolean, theme: ChartTheme): Block {
  const headingHeight = heading ? HEADING_LINE : 0;
  const boxHeight = 2 * BOX_PADDING + configLines.length * MONO_LINE;
  const fixedHeight = headingHeight + 2 * BOX_PADDING + BLOCK_GAP;

  return {
    height: fixedHeight + configLines.length * MONO_LINE,
    render: (top) => {
      const boxTop = top + headingHeight;
      return (
        (heading ? lines(["Config"], LEFT, top, HEADING_LINE, HEADING, theme.text) : "") +
        `<rect x="${coord(LEFT)}" y="${coord(boxTop)}" width="${coord(CONTENT_WIDTH)}"` +
        ` height="${coord(boxHeight)}" fill="${theme.grid}"/>` +
        lines(configLines, LEFT + BOX_PADDING, boxTop + BOX_PADDING, MONO_LINE, MONO, theme.text)
      );
    },
    split: (available) => {
      const fitting = Math.floor((available - fixedHeight) / MONO_LINE);
      if (fitting < 1 || fitting >= configLines.length) return null;
      return [
        configBlock(configLines.slice(0, fitting), heading, theme),
        configBlock(configLines.slice(fitting), false, theme),
      ];
    },
  };
}

function footerBlock(data: ReportData, measure: Measure, theme: ChartTheme): Block {
  const texts = wrapText(data.footer, CONTENT_WIDTH, FOOTER, measure);
  return {
    height: BOX_PADDING + texts.length * FOOTER_LINE,
    render: (top) => rule(top, theme) + lines(texts, LEFT, top + BOX_PADDING, FOOTER_LINE, FOOTER, theme.muted),
  };
}

function buildBlocks(data: ReportData, charts: string[], measure: Measure, theme: ChartTheme): Block[] {
  const blocks: Block[] = [titleBlock(data, measure, theme), fieldsBlock(null, data.header, 2, measure, theme)];
  if (data.changes.length > 0) {
    blocks.push(fieldsBlock("Changes from the recording", data.changes, 1, measure, theme));
  }
  const picks: ReportField[] = [
    { label: "Profile", value: data.profile },
    { label: "Source", value: data.source },
    ...data.picks.map((pick) => ({ label: `Axis ${pick.label}`, value: pick.value })),
  ];
  blocks.push(fieldsBlock("Recommendation", picks, 1, measure, theme));
  data.axes.forEach((axis, index) => {
    blocks.push(axisBlock(axis, charts[index], measure, theme));
  });
  const configWidth = CONTENT_WIDTH - 2 * BOX_PADDING;
  const config = data.config.replace(/\s+$/, "");
  const configLines =
    config === "" ? [] : config.split("\n").flatMap((line) => wrapText(line, configWidth, MONO, measure));
  if (configLines.length > 0) blocks.push(configBlock(configLines, true, theme));
  blocks.push(footerBlock(data, measure, theme));
  return blocks;
}

function svgDocument(body: string, height: number): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${coord(PAGE.width)}" height="${coord(height)}"` +
    ` viewBox="0 0 ${coord(PAGE.width)} ${coord(height)}">` +
    `<rect x="0" y="0" width="${coord(PAGE.width)}" height="${coord(height)}" fill="${PAGE_BACKGROUND}"/>` +
    `${body}</svg>`
  );
}

/** The blocks flowed onto pages: a block that does not fit the rest of a page starts a new one. */
function paginate(blocks: Block[]): string[] {
  const pages: string[] = [];
  const pending = [...blocks];
  let body = "";
  let top = PAGE.margin;
  for (let block = pending.shift(); block !== undefined; block = pending.shift()) {
    const available = PAGE.height - PAGE.margin - top;
    if (block.height <= available) {
      body += block.render(top);
      top += block.height;
      continue;
    }
    if (top > PAGE.margin) {
      pages.push(svgDocument(body, PAGE.height));
      body = "";
      top = PAGE.margin;
      pending.unshift(block);
      continue;
    }
    const parts = block.split?.(available) ?? null;
    if (parts) {
      pending.unshift(...parts);
      continue;
    }
    // Only the config block splits, so anything else taller than a whole page is drawn overflowing
    // the page: a clipped block reads better than a dropped one.
    body += block.render(top);
    top += block.height;
  }
  pages.push(svgDocument(body, PAGE.height));
  return pages;
}

/**
 * `data` and its charts as the SVG pages of the PDF and as the one tall SVG of the PNG. Pure:
 * the only thing it needs from a browser is `measure`, the text width in points.
 */
export function layoutReport(data: ReportData, charts: string[], measure: Measure, theme: ChartTheme): ReportLayout {
  const blocks = buildBlocks(data, charts, measure, theme);

  let top = PAGE.margin;
  let body = "";
  for (const block of blocks) {
    body += block.render(top);
    top += block.height;
  }
  const height = top + PAGE.margin;

  return { pages: paginate(blocks), image: { svg: svgDocument(body, height), width: PAGE.width, height } };
}

export type { Measure, TextStyle } from "./svgText";
