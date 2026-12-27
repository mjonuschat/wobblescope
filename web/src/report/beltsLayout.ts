import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { BeltNames } from "@/pages/session/belts/beltNames";

import type { BeltOffsetColumn, BeltsReportData } from "./beltsData";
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
import { crossSlotHeight } from "./printBelts";
import { headerLayout } from "./reportHeader";
import { rule } from "./shaperTable";
import { coord, HEAD_RULE_ALPHA, type Measure, SVG_NS, textLines, type TextStyle, wrapText } from "./svgText";

const LEFT = PAGE.margin.x;
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin.x;

/** The subtitle, the settings grid, the strip labels and the offsets explanation, all secondary type. */
const SECONDARY: TextStyle = { family: "sans", size: 12, weight: "normal" };
/** The similarity percentage, the one number on the page worth making bigger. */
const BIG: TextStyle = { family: "sans", size: 16, weight: "bold" };
const HEADING: TextStyle = { family: "sans", size: 14, weight: "bold" };
/** The offsets table's column heads and row labels. */
const HEAD: TextStyle = { family: "sans", size: 12, weight: "bold" };
/** The offsets table's values. */
const CELL: TextStyle = { family: "sans", size: 12, weight: "normal" };
export const SECONDARY_LINE = 15;
const BIG_LINE = 21;
const HEADING_LINE = 17;

const STRIP_GAP = 20;

const CHART_GAP = 2;
const CHART_COLUMN_GAP = 20;
/** The two charts' width share: the belt profile gets 5 parts, the cross-belts comparison 3. */
const PROFILE_SHARE = 5;
const CROSS_SHARE = 3;

const NO_OFFSETS_TEXT = "No peaks were paired across the belts.";
const offsetsExplanation = ({ a, b }: BeltNames) =>
  `The letters are the paired peaks of belt ${a} and belt ${b}, from the lowest frequency up. A frequency delta` +
  " near 0 Hz and a small amplitude delta mean the belts respond alike. On the cross-belts chart, the" +
  " dashed line is where the two belts read the same and the shaded zone around it is the tolerance.";

export interface BeltsSlots {
  profile: { width: number; height: number };
  cross: { width: number; height: number };
}

/** The belt profile and the cross-belts comparison, each a full `<svg>` string. */
export interface BeltsCharts {
  profile: string;
  cross: string;
}

interface Placed {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

/** One strip entry: its label above its value, the value wrapped in `style`. */
function stripEntry(
  label: string,
  value: string,
  style: TextStyle,
  lineHeight: number,
  width: number,
  measure: Measure,
): Placed {
  const labelLines = wrapText(label, width, SECONDARY, measure);
  const valueLines = wrapText(value, width, style, measure);

  return {
    height: labelLines.length * SECONDARY_LINE + valueLines.length * lineHeight,
    markup: (x, top, theme) => {
      const markup = textLines(labelLines, x, top, SECONDARY_LINE, SECONDARY, theme.muted);
      const valueTop = top + labelLines.length * SECONDARY_LINE;
      return markup + textLines(valueLines, x, valueTop, lineHeight, style, theme.text);
    },
  };
}

/** The result strip: similarity, belt level and mechanical health side by side on a tinted band. */
function stripLayout(data: BeltsReportData, width: number, measure: Measure): Placed {
  const entryWidth = (width - 2 * STRIP_PADDING.x - 2 * STRIP_GAP) / 3;
  const entries = [
    stripEntry("Estimated similarity", data.similarity, BIG, BIG_LINE, entryWidth, measure),
    stripEntry("Belt level", data.beltLevel, SECONDARY, SECONDARY_LINE, entryWidth, measure),
    stripEntry("Mechanical health", data.health, SECONDARY, SECONDARY_LINE, entryWidth, measure),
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

/** The widths of the two chart columns, in a 5 : 3 ratio with one gap between them. */
function chartColumns(width: number): { profile: { x: number; width: number }; cross: { x: number; width: number } } {
  const unit = (width - CHART_COLUMN_GAP) / (PROFILE_SHARE + CROSS_SHARE);
  const profileWidth = unit * PROFILE_SHARE;
  const crossWidth = unit * CROSS_SHARE;
  return {
    profile: { x: LEFT, width: profileWidth },
    cross: { x: LEFT + profileWidth + CHART_COLUMN_GAP, width: crossWidth },
  };
}

interface Table {
  width: number;
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

const OFFSETS_CORNER = "Peaks";
const OFFSETS_FREQ_LABEL = "Frequency delta";
const OFFSETS_AMP_LABEL = "Amplitude delta";

/** The offsets table's column widths, once its natural (unwrapped) widths are scaled to fit `maxWidth`. */
interface OffsetColumnWidths {
  /** Each letter column's full width, label column included at index -1 via `rowLabelWidth`. */
  rowLabelWidth: number;
  letterWidths: number[];
  /** The table's total width: the scaled row label column plus every scaled letter column. */
  width: number;
  /** Each column's width with its padding taken out, for wrapping the text that goes inside it. */
  rowLabelTextWidth: number;
  letterTextWidths: number[];
}

/**
 * The offsets table's natural column widths, from its row labels and every letter column's
 * widest cell, scaled down to fit `maxWidth` when they measure wider (like the header's motors
 * table); never scaled up.
 */
function offsetColumnWidths(offsets: BeltOffsetColumn[], maxWidth: number, measure: Measure): OffsetColumnWidths {
  const rowLabelNatural =
    Math.max(measure(OFFSETS_CORNER, HEAD), measure(OFFSETS_FREQ_LABEL, CELL), measure(OFFSETS_AMP_LABEL, CELL)) +
    2 * TABLE_CELL_PADDING;
  const letterNatural = offsets.map(
    (offset) =>
      Math.max(
        measure(offset.letter, HEAD),
        measure(offset.frequencyDelta, CELL),
        measure(offset.amplitudeDelta, CELL),
      ) +
      2 * TABLE_CELL_PADDING,
  );
  const measured = rowLabelNatural + letterNatural.reduce((sum, w) => sum + w, 0);
  const scale = measured > maxWidth ? maxWidth / measured : 1;
  const rowLabelWidth = rowLabelNatural * scale;
  const letterWidths = letterNatural.map((w) => w * scale);

  return {
    rowLabelWidth,
    letterWidths,
    width: measured * scale,
    rowLabelTextWidth: Math.max(rowLabelWidth - 2 * TABLE_CELL_PADDING, 1),
    letterTextWidths: letterWidths.map((w) => Math.max(w - 2 * TABLE_CELL_PADDING, 1)),
  };
}

/** Every offsets table cell wrapped to its column's text width, with each row's resulting height. */
interface OffsetCells {
  cornerLines: string[];
  freqLabelLines: string[];
  ampLabelLines: string[];
  letterLines: string[][];
  freqValueLines: string[][];
  ampValueLines: string[][];
  headRowHeight: number;
  freqRowHeight: number;
  ampRowHeight: number;
}

/** Wraps every offsets table cell to the widths `columns` scaled, and measures each row's height from the tallest cell it wrapped to. */
function wrapOffsetCells(offsets: BeltOffsetColumn[], columns: OffsetColumnWidths, measure: Measure): OffsetCells {
  const { rowLabelTextWidth, letterTextWidths } = columns;
  const cornerLines = wrapText(OFFSETS_CORNER, rowLabelTextWidth, HEAD, measure);
  const freqLabelLines = wrapText(OFFSETS_FREQ_LABEL, rowLabelTextWidth, CELL, measure);
  const ampLabelLines = wrapText(OFFSETS_AMP_LABEL, rowLabelTextWidth, CELL, measure);
  const letterLines = offsets.map((offset, index) => wrapText(offset.letter, letterTextWidths[index], HEAD, measure));
  const freqValueLines = offsets.map((offset, index) =>
    wrapText(offset.frequencyDelta, letterTextWidths[index], CELL, measure),
  );
  const ampValueLines = offsets.map((offset, index) =>
    wrapText(offset.amplitudeDelta, letterTextWidths[index], CELL, measure),
  );

  const lineCount = (cells: string[][]) => Math.max(1, ...cells.map((lines) => lines.length));
  return {
    cornerLines,
    freqLabelLines,
    ampLabelLines,
    letterLines,
    freqValueLines,
    ampValueLines,
    headRowHeight: Math.max(cornerLines.length, lineCount(letterLines)) * TABLE_ROW_LINE,
    freqRowHeight: Math.max(freqLabelLines.length, lineCount(freqValueLines)) * TABLE_ROW_LINE,
    ampRowHeight: Math.max(ampLabelLines.length, lineCount(ampValueLines)) * TABLE_ROW_LINE,
  };
}

/**
 * The offsets table turned on its side: the paired peaks' letters as column heads, "Frequency
 * delta" and "Amplitude delta" as row labels. Scaled down to fit `maxWidth` when it measures
 * wider, like the header's motors table, and every cell wrapped to its scaled column width so a
 * crowded band of peaks grows taller rather than spilling its columns into one another.
 */
function offsetsTable(offsets: BeltOffsetColumn[], maxWidth: number, measure: Measure): Table {
  const columns = offsetColumnWidths(offsets, maxWidth, measure);
  const { width, rowLabelWidth, letterWidths } = columns;
  const cells = wrapOffsetCells(offsets, columns, measure);
  const { cornerLines, freqLabelLines, ampLabelLines, letterLines, freqValueLines, ampValueLines } = cells;
  const { headRowHeight, freqRowHeight, ampRowHeight } = cells;

  const row = (
    x: number,
    y: number,
    labelLines: string[],
    valueLines: string[][],
    labelStyle: TextStyle,
    valueStyle: TextStyle,
    labelFill: string,
    valueFill: string,
  ) => {
    let markup = textLines(labelLines, x + TABLE_CELL_PADDING, y, TABLE_ROW_LINE, labelStyle, labelFill);
    let cellX = x + rowLabelWidth;
    valueLines.forEach((lines, index) => {
      markup += textLines(lines, cellX + TABLE_CELL_PADDING, y, TABLE_ROW_LINE, valueStyle, valueFill);
      cellX += letterWidths[index];
    });
    return markup;
  };

  return {
    width,
    height: headRowHeight + freqRowHeight + ampRowHeight,
    markup: (x, top, theme) => {
      let markup = row(x, top, cornerLines, letterLines, HEAD, HEAD, theme.muted, theme.text);
      markup += rule(x, top + headRowHeight, width, theme.alpha(theme.text, HEAD_RULE_ALPHA));
      markup += row(x, top + headRowHeight, freqLabelLines, freqValueLines, CELL, CELL, theme.muted, theme.text);
      markup += row(
        x,
        top + headRowHeight + freqRowHeight,
        ampLabelLines,
        ampValueLines,
        CELL,
        CELL,
        theme.muted,
        theme.text,
      );
      return markup;
    },
  };
}

/**
 * The offsets explanation, under the belt profile chart in the left column. Shown even without
 * any paired peaks: it still describes what the cross-belts chart means, which the empty right
 * column alone would not.
 */
function explanationLayout(names: BeltNames, width: number, measure: Measure): Placed {
  const lines = wrapText(offsetsExplanation(names), width, SECONDARY, measure);
  return {
    height: lines.length * SECONDARY_LINE,
    markup: (x, top, theme) => textLines(lines, x, top, SECONDARY_LINE, SECONDARY, theme.muted),
  };
}

/**
 * The right column's block under the cross-belts chart: the offsets table, or the page's wording
 * when no peaks were paired at all.
 */
function rightBlockLayout(data: BeltsReportData, width: number, measure: Measure): Placed {
  if (data.offsets.length === 0) {
    const lines = wrapText(NO_OFFSETS_TEXT, width, SECONDARY, measure);
    return {
      height: lines.length * SECONDARY_LINE,
      markup: (x, top, theme) => textLines(lines, x, top, SECONDARY_LINE, SECONDARY, theme.muted),
    };
  }

  return offsetsTable(data.offsets, width, measure);
}

interface Geometry {
  header: Placed;
  strip: Placed;
  headingTop: number;
  headingHeight: number;
  headings: { profile: string[]; cross: string[] };
  columns: { profile: { x: number; width: number }; cross: { x: number; width: number } };
  chartTop: number;
  explanation: Placed;
  explanationTop: number;
  rightBlock: Placed;
  rightBlockTop: number;
  slots: BeltsSlots;
}

/** Where everything on the page goes; `beltsSlots` and `layoutBeltsReport` always agree. */
function pageGeometry(data: BeltsReportData, measure: Measure): Geometry {
  const header = headerLayout({ ...data, explored: false }, CONTENT_WIDTH, measure);
  const strip = stripLayout(data, CONTENT_WIDTH, measure);
  const columns = chartColumns(CONTENT_WIDTH);

  const headings = {
    profile: wrapText("Belts frequency profiles", columns.profile.width, HEADING, measure),
    cross: wrapText("Cross-belts comparison", columns.cross.width, HEADING, measure),
  };
  const headingHeight = Math.max(headings.profile.length, headings.cross.length) * HEADING_LINE;

  const headingTop = PAGE.margin.top + header.height + BLOCK_GAP + strip.height + BLOCK_GAP;
  const chartTop = headingTop + headingHeight + CHART_GAP;
  const bottom = PAGE.height - PAGE.margin.bottom - FOOTER_LINE - BLOCK_GAP;

  const explanation = explanationLayout(data.names, columns.profile.width, measure);
  const explanationTop = bottom - explanation.height;
  const profileHeight = Math.max(0, explanationTop - BLOCK_GAP - chartTop);

  // The cross slot is only as tall as its square plot needs, so the table sits directly under it
  // rather than bottom-aligned to the footer like the left column. A table tall enough to not
  // otherwise fit shrinks the slot instead.
  const rightBlock = rightBlockLayout(data, columns.cross.width, measure);
  const available = Math.max(0, bottom - chartTop - BLOCK_GAP - rightBlock.height);
  const crossHeight = Math.min(crossSlotHeight(columns.cross.width), available);
  const rightBlockTop = chartTop + crossHeight + BLOCK_GAP;

  return {
    header,
    strip,
    headingTop,
    headingHeight,
    headings,
    columns,
    chartTop,
    explanation,
    explanationTop,
    rightBlock,
    rightBlockTop,
    slots: {
      profile: { width: columns.profile.width, height: profileHeight },
      cross: { width: columns.cross.width, height: crossHeight },
    },
  };
}

/** The size each chart is rendered at, so it fills its slot exactly. */
export function beltsSlots(data: BeltsReportData, measure: Measure): BeltsSlots {
  return pageGeometry(data, measure).slots;
}

/**
 * `data` and its charts as one A3 landscape page. Pure: the only thing it needs from a browser is
 * `measure`, the width of a piece of text in points.
 */
export function layoutBeltsReport(
  data: BeltsReportData,
  charts: BeltsCharts,
  measure: Measure,
  theme: ChartTheme,
): string {
  const geometry = pageGeometry(data, measure);
  const stripTop = PAGE.margin.top + geometry.header.height + BLOCK_GAP;

  let body = geometry.header.markup(LEFT, PAGE.margin.top, theme);
  body += geometry.strip.markup(LEFT, stripTop, theme);

  const profileBox = { x: geometry.columns.profile.x, y: geometry.chartTop, ...geometry.slots.profile };
  const crossBox = { x: geometry.columns.cross.x, y: geometry.chartTop, ...geometry.slots.cross };

  body += textLines(geometry.headings.profile, profileBox.x, geometry.headingTop, HEADING_LINE, HEADING, theme.text);
  body += textLines(geometry.headings.cross, crossBox.x, geometry.headingTop, HEADING_LINE, HEADING, theme.text);
  body += nestChart(charts.profile, profileBox);
  body += nestChart(charts.cross, crossBox);

  body += geometry.explanation.markup(geometry.columns.profile.x, geometry.explanationTop, theme);
  body += geometry.rightBlock.markup(geometry.columns.cross.x, geometry.rightBlockTop, theme);
  body += footerMarkup(data.footer, theme);

  return (
    `<svg xmlns="${SVG_NS}" width="${PAGE.width}" height="${PAGE.height}"` +
    ` viewBox="0 0 ${PAGE.width} ${PAGE.height}">` +
    `<rect x="0" y="0" width="${PAGE.width}" height="${PAGE.height}" fill="${PAGE_BACKGROUND}"/>${body}</svg>`
  );
}
