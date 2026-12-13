import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { PAIRS_PER_ROW, type MotorTable, type ReportData, type ReportField } from "./reportData";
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

const TITLE: TextStyle = { family: "sans", size: 20, weight: "bold" };
/** The subtitle, the explored note and the settings grid, all secondary type. */
const SECONDARY: TextStyle = { family: "sans", size: 12, weight: "normal" };
const MOTOR: TextStyle = { family: "sans", size: 12, weight: "normal" };
const MOTOR_HEAD: TextStyle = { family: "sans", size: 12, weight: "bold" };

const TITLE_LINE = 25;
const SECONDARY_LINE = 15;
const MOTOR_LINE = 15;

const NOTE_GAP = 9;
const GRID_GAP = 10;
const LABEL_GAP = 8;
const GRID_TOP = 3;
const CELL_PADDING = 5;
const MOTORS_GAP = 20;
/** However wide the motors table measures, the title and the settings keep this share of the width. */
const MIN_LEFT_SHARE = 0.55;

const EXPLORED_NOTE = "explored, not saved";
const AUTOTUNE_NOTE = "TMC Autotune not detected";

export interface ReportHeader {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

interface Part {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

/** The fields `titlePart` reads. */
export type TitleData = Pick<ReportData, "title" | "subtitle" | "explored">;

/** The fields `headerLayout` reads. */
export type HeaderData = Pick<ReportData, "title" | "subtitle" | "explored" | "settings" | "motors">;

/**
 * The title, with the subtitle always on its own line below it. The explored note sits next to the
 * title when that still fits the width, or else becomes a line of its own above the subtitle.
 */
export function titlePart(data: TitleData, width: number, measure: Measure): Part {
  const title = wrapText(data.title, width, TITLE, measure);
  const titleWidth = measure(title[title.length - 1], TITLE);
  const exploredWidth = NOTE_GAP + measure(EXPLORED_NOTE, SECONDARY);
  const exploredInline = data.explored && titleWidth + exploredWidth <= width;
  const exploredLines = data.explored && !exploredInline ? wrapText(EXPLORED_NOTE, width, SECONDARY, measure) : [];
  const wrapped = [...exploredLines, ...wrapText(data.subtitle, width, SECONDARY, measure)];

  return {
    height: title.length * TITLE_LINE + wrapped.length * SECONDARY_LINE,
    markup: (x, top, theme) => {
      let markup = textLines(title, x, top, TITLE_LINE, TITLE, theme.text);
      if (exploredInline) {
        const baseline = baselineOf(top + (title.length - 1) * TITLE_LINE, TITLE_LINE, TITLE);
        markup += textElement(EXPLORED_NOTE, x + titleWidth + NOTE_GAP, baseline, SECONDARY, theme.muted);
      }
      return markup + textLines(wrapped, x, top + title.length * TITLE_LINE, SECONDARY_LINE, SECONDARY, theme.muted);
    },
  };
}

/**
 * The settings as label and value pairs, three pairs to a row at fixed positions (see `ReportData.settings`).
 * A null cell draws nothing but still holds its column; column label widths and row heights come
 * from the non-null cells only, so an entirely null row costs no height.
 */
export function settingsPart(
  fields: (ReportField | null)[],
  width: number,
  measure: Measure,
): Part & { labelWidths: number[] } {
  const pairWidth = (width - (PAIRS_PER_ROW - 1) * GRID_GAP) / PAIRS_PER_ROW;
  const labelWidths = Array.from({ length: PAIRS_PER_ROW }, (_, pair) => {
    const labels = fields
      .filter((_, index) => index % PAIRS_PER_ROW === pair)
      .filter((f): f is ReportField => f !== null)
      .map((f) => measure(f.label, SECONDARY));
    return Math.min(pairWidth * 0.6, Math.max(0, ...labels) + LABEL_GAP);
  });

  const rows: ({ label: string[]; value: string[] } | null)[][] = [];
  for (let index = 0; index < fields.length; index += PAIRS_PER_ROW) {
    rows.push(
      fields.slice(index, index + PAIRS_PER_ROW).map((field, pair) =>
        field === null
          ? null
          : {
              label: wrapText(field.label, labelWidths[pair] - LABEL_GAP, SECONDARY, measure),
              value: wrapText(field.value, pairWidth - labelWidths[pair], SECONDARY, measure),
            },
      ),
    );
  }
  const heights = rows.map(
    (row) =>
      Math.max(0, ...row.map((entry) => (entry ? Math.max(entry.label.length, entry.value.length) : 0))) *
      SECONDARY_LINE,
  );

  return {
    height: heights.reduce((sum, height) => sum + height, 0),
    labelWidths,
    markup: (x, top, theme) => {
      let markup = "";
      let y = top;
      rows.forEach((row, index) => {
        row.forEach((entry, pair) => {
          if (entry === null) return;
          const pairX = x + pair * (pairWidth + GRID_GAP);
          markup += textLines(entry.label, pairX, y, SECONDARY_LINE, SECONDARY, theme.muted);
          markup += textLines(entry.value, pairX + labelWidths[pair], y, SECONDARY_LINE, SECONDARY, theme.text);
        });
        y += heights[index];
      });
      return markup;
    },
  };
}

/**
 * The recorded X and Y steppers, in the smallest type, with the autotune note when there is none.
 * A table whose content measures wider than `maxWidth` has its columns scaled down to it and its
 * cells wrapped, so a long motor name cannot push the table into the settings grid.
 */
export function motorsPart(motors: MotorTable | null, maxWidth: number, measure: Measure): Part & { width: number } {
  if (motors === null) return { width: 0, height: 0, markup: () => "" };

  const natural = motors.columns.map(
    (column, index) =>
      Math.max(measure(column.label, MOTOR_HEAD), ...motors.rows.map((row) => measure(row[index], MOTOR))) +
      2 * CELL_PADDING,
  );
  const measured = natural.reduce((sum, column) => sum + column, 0);
  const scale = measured > maxWidth ? maxWidth / measured : 1;
  const widths = natural.map((column) => column * scale);
  const width = measured * scale;
  const textWidths = widths.map((column) => Math.max(column - 2 * CELL_PADDING, 1));

  const heads = motors.columns.map((column, index) => wrapText(column.label, textWidths[index], MOTOR_HEAD, measure));
  const rows = motors.rows.map((row) => row.map((text, index) => wrapText(text, textWidths[index], MOTOR, measure)));
  const lineCount = (cells: string[][]) => Math.max(...cells.map((lines) => lines.length));
  const headHeight = lineCount(heads) * MOTOR_LINE;
  const rowHeights = rows.map((row) => lineCount(row) * MOTOR_LINE);
  const note = motors.autotune ? [] : [AUTOTUNE_NOTE];

  const cellMarkup = (x: number, top: number, cells: string[][], style: TextStyle, fill: string) => {
    let cellX = x;
    return cells
      .map((lines, column) => {
        const markup = textLines(lines, cellX + CELL_PADDING, top, MOTOR_LINE, style, fill);
        cellX += widths[column];
        return markup;
      })
      .join("");
  };

  return {
    width,
    height: headHeight + rowHeights.reduce((sum, height) => sum + height, 0) + note.length * MOTOR_LINE,
    markup: (x, top, theme) => {
      let markup = cellMarkup(x, top, heads, MOTOR_HEAD, theme.muted);
      markup +=
        `<line x1="${coord(x)}" y1="${coord(top + headHeight)}" x2="${coord(x + width)}"` +
        ` y2="${coord(top + headHeight)}" stroke="${theme.alpha(theme.text, HEAD_RULE_ALPHA)}" stroke-width="0.6"/>`;
      let y = top + headHeight;
      rows.forEach((row, index) => {
        markup += cellMarkup(x, y, row, MOTOR, theme.text);
        y += rowHeights[index];
      });
      return markup + textLines(note, x + CELL_PADDING, y, MOTOR_LINE, MOTOR, theme.text);
    },
  };
}

/**
 * The page's header `width` wide: the title with the subtitle and the settings grid on the left,
 * the recorded motors on the right.
 */
export function headerLayout(data: HeaderData, width: number, measure: Measure): ReportHeader {
  const minLeft = width * MIN_LEFT_SHARE;
  const motors = motorsPart(data.motors, width - minLeft - MOTORS_GAP, measure);
  const leftWidth = motors.width === 0 ? width : width - motors.width - MOTORS_GAP;
  const title = titlePart(data, leftWidth, measure);
  const settings = settingsPart(data.settings, leftWidth, measure);
  const settingsTop = title.height + GRID_TOP;

  return {
    height: Math.max(settingsTop + settings.height, motors.height),
    markup: (x, top, theme) =>
      title.markup(x, top, theme) +
      settings.markup(x, top + settingsTop, theme) +
      motors.markup(x + width - motors.width, top, theme),
  };
}
