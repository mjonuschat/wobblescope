import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import type { ReportAxis, ShaperRow } from "./reportData";
import {
  baselineOf,
  coord,
  HEAD_RULE_ALPHA,
  type Measure,
  textElement,
  textLines,
  type TextStyle,
  wrapText,
} from "./svgText";

const CELL: TextStyle = { family: "sans", size: 12, weight: "normal" };
const PICKED_CELL: TextStyle = { family: "sans", size: 12, weight: "bold" };
const HEAD: TextStyle = { family: "sans", size: 12, weight: "bold" };

const ROW_LINE = 16;
const CELL_PADDING = 5;
/** The column the picked row's check goes in; it carries no text, so it needs no measuring. */
const MARK_WIDTH = 14;

const HEADS = ["Shaper", "Frequency", "Vibrations", "Smoothing", "Max accel"] as const;

/** The rule between rows, as a share of the text colour on white. */
const ROW_RULE_ALPHA = 0.12;

export interface ShaperTable {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

function cellsOf(row: ShaperRow): string[] {
  return [row.name, row.freq, row.vibrations, row.smoothing, row.maxAccel];
}

/** A hairline from (x, y) across `width`. */
export function rule(x: number, y: number, width: number, stroke: string): string {
  return (
    `<line x1="${coord(x)}" y1="${coord(y)}" x2="${coord(x + width)}" y2="${coord(y)}"` +
    ` stroke="${stroke}" stroke-width="0.6"/>`
  );
}

/** The picked row's check, drawn as a stroke because the PDF's font has no ✓. */
function checkMark(x: number, top: number, theme: ChartTheme): string {
  const path =
    `M ${coord(x + 3)} ${coord(top + 0.52 * ROW_LINE)}` +
    ` L ${coord(x + 6)} ${coord(top + 0.72 * ROW_LINE)}` +
    ` L ${coord(x + 11.5)} ${coord(top + 0.3 * ROW_LINE)}`;
  return (
    `<path d="${path}" fill="none" stroke="${theme.success}" stroke-width="1.8"` +
    ` stroke-linecap="round" stroke-linejoin="round"/>`
  );
}

/**
 * `axis`' shaper rows as a table `width` wide: a head row above the rows, the picked one bold and
 * checked, the unfitted ones muted. An axis with no rows shows its note instead.
 */
export function shaperTableLayout(axis: ReportAxis, width: number, measure: Measure): ShaperTable {
  if (axis.rows.length === 0) {
    const note = axis.note === null ? [] : wrapText(axis.note, width, CELL, measure);
    return {
      height: note.length * ROW_LINE,
      markup: (x, top, theme) => textLines(note, x, top, ROW_LINE, CELL, theme.muted),
    };
  }

  const natural = HEADS.map(
    (head, column) =>
      Math.max(measure(head, HEAD), ...axis.rows.map((row) => measure(cellsOf(row)[column], CELL))) + 2 * CELL_PADDING,
  );
  // The columns always fill their page column exactly, so a wide table stays inside the margins.
  const scale = (width - MARK_WIDTH) / natural.reduce((sum, column) => sum + column, 0);
  const widths = natural.map((column) => column * scale);

  const cellMarkup = (x: number, texts: string[], baseline: number, style: TextStyle, fill: string) => {
    let cellX = x + MARK_WIDTH;
    return texts
      .map((text, column) => {
        const element = textElement(text, cellX + CELL_PADDING, baseline, style, fill);
        cellX += widths[column];
        return element;
      })
      .join("");
  };

  return {
    height: (axis.rows.length + 1) * ROW_LINE,
    markup: (x, top, theme) => {
      let markup = cellMarkup(x, [...HEADS], baselineOf(top, ROW_LINE, HEAD), HEAD, theme.muted);
      markup += rule(x, top + ROW_LINE, width, theme.alpha(theme.text, HEAD_RULE_ALPHA));
      axis.rows.forEach((row, index) => {
        const rowTop = top + (index + 1) * ROW_LINE;
        const style = row.picked ? PICKED_CELL : CELL;
        const fill = row.unfitted ? theme.muted : theme.text;
        markup += cellMarkup(x, cellsOf(row), baselineOf(rowTop, ROW_LINE, style), style, fill);
        if (row.picked) markup += checkMark(x, rowTop, theme);
        markup += rule(x, rowTop + ROW_LINE, width, theme.alpha(theme.text, ROW_RULE_ALPHA));
      });
      return markup;
    },
  };
}
