import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";

import { footerMarkup, nestChart, PAGE } from "./layout";
import type { VibrationsChart } from "./printVibrations";
import { motorsPart, settingsPart } from "./reportHeader";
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
import type { VibrationsReportData } from "./vibrationsData";

const LEFT = PAGE.margin.x;
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin.x;

const TITLE: TextStyle = { family: "sans", size: 20, weight: "bold" };
/** The subtitle, the settings grid, the strip labels and the motor note, all secondary type. */
const SECONDARY: TextStyle = { family: "sans", size: 12, weight: "normal" };
/** A range's values, the resonance strip's pick line scaled down to 14 pt. */
const RANGE: TextStyle = { family: "sans", size: 14, weight: "bold" };
const HEADING: TextStyle = { family: "sans", size: 14, weight: "bold" };
const BADGE_NUMBER: TextStyle = { family: "sans", size: 10, weight: "bold" };

const TITLE_LINE = 25;
const SECONDARY_LINE = 15;
const RANGE_LINE = 18;
const HEADING_LINE = 17;
const FOOTER_LINE = 13;

const BLOCK_GAP = 7;
const COLUMN_GAP = 14;
const CHART_GAP = 2;
const GRID_TOP = 3;
const LABEL_GAP = 8;
const MOTORS_GAP = 20;
/** However wide the motors table measures, the title and the settings keep this share of the width. */
const MIN_LEFT_SHARE = 0.55;

const STRIP_PADDING = { x: 10, y: 5 };
const STRIP_RADIUS = 3;
const STRIP_FILL = "rgb(246, 247, 249)";
const STRIP_GAP = 20;
/** The speed entry gets 1 part of the strip width, the angle entry 1.6 parts. */
const ANGLE_SHARE = 1.6;

const BADGE_DIAMETER = 15;
const BADGE_TEXT_GAP = 6;
const GROUP_GAP = 14;

const PAGE_BACKGROUND = "rgb(255, 255, 255)";

/** The six headings in reading order, each drawn over its cell. */
function headingsOf(data: VibrationsReportData): { chart: VibrationsChart; text: string }[] {
  return [
    { chart: "polarAngle", text: `Polar angle energy profile (${data.symmetry})` },
    { chart: "speed", text: "Global speed energy profile" },
    { chart: "angular", text: "Angular speed energy profiles" },
    { chart: "polarHeatmap", text: "Polar vibrations heatmap" },
    { chart: "heatmap", text: "Vibrations heatmap" },
    { chart: "motor", text: data.motorHeading },
  ];
}

export interface VibrationsSlots {
  cells: Record<VibrationsChart, { width: number; height: number }>;
}

/** The four vector charts as full `<svg>` strings, the two heatmaps as data URLs. */
export interface VibrationsCharts {
  svg: Partial<Record<"polarAngle" | "speed" | "angular" | "motor", string>>;
  images: Partial<Record<"polarHeatmap" | "heatmap", string>>;
}

interface Placed {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

interface PlacedBadge {
  number: number;
  /** Centre of the badge, relative to the entry's content. */
  cx: number;
  line: number;
}

interface StripLine {
  badges: PlacedBadge[];
  texts: { x: number; text: string }[];
}

/**
 * One strip entry: its label over the ranges flowing left to right, each a green numbered badge
 * with its text. A range too wide for the rest of its line starts a line of its own; an empty
 * list draws the page's wording for it instead.
 */
function stripEntry(
  label: string,
  ranges: { number: number; text: string }[],
  empty: string,
  width: number,
  measure: Measure,
): Placed {
  const labelLines = wrapText(label, width, SECONDARY, measure);
  const emptyLines = ranges.length === 0 ? wrapText(empty, width, SECONDARY, measure) : [];

  const textX = BADGE_DIAMETER + BADGE_TEXT_GAP;
  const lines: StripLine[] = [];
  const startLine = (): StripLine => ({ badges: [], texts: [] });
  let current = startLine();
  let cursor = 0;
  const newline = () => {
    lines.push(current);
    current = startLine();
    cursor = 0;
  };
  for (const range of ranges) {
    const wrapped = wrapText(range.text, width - textX, RANGE, measure);
    const single = wrapped.length === 1 ? textX + measure(range.text, RANGE) : Number.POSITIVE_INFINITY;
    if (cursor > 0 && cursor + single > width) newline();
    if (single === Number.POSITIVE_INFINITY) {
      if (cursor > 0) newline();
      wrapped.forEach((text, index) => {
        const line = lines.length;
        current.texts.push({ x: textX, text });
        if (index === 0) current.badges.push({ number: range.number, cx: BADGE_DIAMETER / 2, line });
        newline();
      });
    } else {
      current.badges.push({ number: range.number, cx: cursor + BADGE_DIAMETER / 2, line: lines.length });
      current.texts.push({ x: cursor + textX, text: range.text });
      cursor += single + GROUP_GAP;
    }
  }
  if (cursor > 0) lines.push(current);

  const badgeMarkup = (badge: PlacedBadge, contentTop: number, x: number, theme: ChartTheme) => {
    const number = String(badge.number);
    const cy = contentTop + badge.line * RANGE_LINE + RANGE_LINE / 2;
    return (
      `<circle cx="${coord(x + badge.cx)}" cy="${coord(cy)}" r="${coord(BADGE_DIAMETER / 2)}"` +
      ` fill="${theme.success}"/>` +
      textElement(
        number,
        x + badge.cx - measure(number, BADGE_NUMBER) / 2,
        cy + BADGE_NUMBER.size * 0.35,
        BADGE_NUMBER,
        theme.onFill(theme.success),
      )
    );
  };

  return {
    height: labelLines.length * SECONDARY_LINE + lines.length * RANGE_LINE + emptyLines.length * SECONDARY_LINE,
    markup: (x, top, theme) => {
      let markup = textLines(labelLines, x, top, SECONDARY_LINE, SECONDARY, theme.muted);
      const contentTop = top + labelLines.length * SECONDARY_LINE;
      lines.forEach((line, index) => {
        const lineTop = contentTop + index * RANGE_LINE;
        for (const badge of line.badges) markup += badgeMarkup(badge, contentTop, x, theme);
        for (const entry of line.texts) {
          markup += textElement(entry.text, x + entry.x, baselineOf(lineTop, RANGE_LINE, RANGE), RANGE, theme.text);
        }
      });
      return markup + textLines(emptyLines, x, contentTop, SECONDARY_LINE, SECONDARY, theme.muted);
    },
  };
}

interface Strip {
  height: number;
  markup: (x: number, top: number, theme: ChartTheme) => string;
}

/** The recommendation strip: the speed ranges and the angle ranges side by side on a tinted band. */
function stripLayout(data: VibrationsReportData, width: number, measure: Measure): Strip {
  const unit = (width - STRIP_GAP) / (1 + ANGLE_SHARE);
  const entries = [
    stripEntry("Recommended speed ranges", data.speedRanges, "No recommended speed ranges were found.", unit, measure),
    stripEntry("Good angle ranges", data.angleRanges, "No good angle ranges were found.", unit * ANGLE_SHARE, measure),
  ];
  const height = 2 * STRIP_PADDING.y + Math.max(...entries.map((entry) => entry.height));

  return {
    height,
    markup: (x, top, theme) => {
      let markup =
        `<rect x="${coord(x)}" y="${coord(top)}" width="${coord(width)}" height="${coord(height)}"` +
        ` rx="${STRIP_RADIUS}" fill="${STRIP_FILL}"/>`;
      let entryX = x + STRIP_PADDING.x;
      for (const [index, entry] of entries.entries()) {
        markup += entry.markup(entryX, top + STRIP_PADDING.y, theme);
        entryX += (index === 0 ? unit : unit * ANGLE_SHARE) + STRIP_GAP;
      }
      return markup;
    },
  };
}

/**
 * The page's header `width` wide: the title with the subtitle on its own line, the settings grid
 * with the Chip pair on its own full-width row below it, and the recorded motors on the right.
 */
function vibrationsHeader(data: VibrationsReportData, width: number, measure: Measure): Placed {
  const minLeft = width * MIN_LEFT_SHARE;
  const motors = motorsPart(data.motors, width - minLeft - MOTORS_GAP, measure);
  const leftWidth = motors.width === 0 ? width : width - motors.width - MOTORS_GAP;

  const title = wrapText(data.title, leftWidth, TITLE, measure);
  const subtitle = wrapText(data.subtitle, leftWidth, SECONDARY, measure);
  const settings = settingsPart(data.settings, leftWidth, measure);

  const chipLabelWidth = Math.max(settings.labelWidths[0], measure("Chip", SECONDARY) + LABEL_GAP);
  const chipLines = wrapText(data.chip, leftWidth - chipLabelWidth, SECONDARY, measure);
  const chipHeight = Math.max(1, chipLines.length) * SECONDARY_LINE;

  const leftHeight =
    title.length * TITLE_LINE + subtitle.length * SECONDARY_LINE + GRID_TOP + settings.height + chipHeight;
  const chipTop = title.length * TITLE_LINE + subtitle.length * SECONDARY_LINE + GRID_TOP + settings.height;

  return {
    height: Math.max(leftHeight, motors.height),
    markup: (x, top, theme) => {
      let markup = textLines(title, x, top, TITLE_LINE, TITLE, theme.text);
      markup += textLines(subtitle, x, top + title.length * TITLE_LINE, SECONDARY_LINE, SECONDARY, theme.muted);
      markup += settings.markup(
        x,
        top + title.length * TITLE_LINE + subtitle.length * SECONDARY_LINE + GRID_TOP,
        theme,
      );
      const chipY = top + chipTop;
      markup += textElement("Chip", x, baselineOf(chipY, SECONDARY_LINE, SECONDARY), SECONDARY, theme.muted);
      markup += textLines(chipLines, x + chipLabelWidth, chipY, SECONDARY_LINE, SECONDARY, theme.text);
      return markup + motors.markup(x + width - motors.width, top, theme);
    },
  };
}

interface Geometry {
  header: Placed;
  strip: Placed;
  headings: string[][];
  headingHeight: number;
  columns: { x: number; width: number }[];
  columnTop: number;
  rowHeight: number;
  slots: VibrationsSlots;
}

/** Where everything on the page goes; `vibrationsSlots` and `layoutVibrationsReport` always agree. */
function pageGeometry(data: VibrationsReportData, measure: Measure): Geometry {
  const header = vibrationsHeader(data, CONTENT_WIDTH, measure);
  const strip = stripLayout(data, CONTENT_WIDTH, measure);

  const unit = (CONTENT_WIDTH - 2 * COLUMN_GAP) / 18;
  const widths = [4 * unit, 8 * unit, 6 * unit];
  const columns = widths.map((width, index) => ({
    x: LEFT + widths.slice(0, index).reduce((sum, w) => sum + w, 0) + index * COLUMN_GAP,
    width,
  }));

  const listed = headingsOf(data);
  const headings = listed.map((heading, index) => wrapText(heading.text, columns[index % 3].width, HEADING, measure));
  const headingHeight = Math.max(1, ...headings.map((lines) => lines.length)) * HEADING_LINE;

  const columnTop = PAGE.margin.top + header.height + BLOCK_GAP + strip.height + BLOCK_GAP;
  const columnBottom = PAGE.height - PAGE.margin.bottom - FOOTER_LINE - BLOCK_GAP;
  const rowHeight = (columnBottom - columnTop) / 2;
  const cellHeight = Math.max(0, rowHeight - headingHeight - CHART_GAP);

  const cells = {
    polarAngle: { width: widths[0], height: cellHeight },
    speed: { width: widths[1], height: cellHeight },
    angular: { width: widths[2], height: cellHeight },
    polarHeatmap: { width: widths[0], height: cellHeight },
    heatmap: { width: widths[1], height: cellHeight },
    motor: { width: widths[2], height: cellHeight },
  };
  return { header, strip, headings, headingHeight, columns, columnTop, rowHeight, slots: { cells } };
}

/** The size each chart is rendered at, so it fills its slot exactly. */
export function vibrationsSlots(data: VibrationsReportData, measure: Measure): VibrationsSlots {
  return pageGeometry(data, measure).slots;
}

/** A heatmap image at its slot size, or nothing when the caller has no image for the cell. */
function imageMarkup(href: string | undefined, box: { x: number; y: number; width: number; height: number }): string {
  if (href === undefined) return "";
  return (
    `<image x="${coord(box.x)}" y="${coord(box.y)}" width="${coord(box.width)}" height="${coord(box.height)}"` +
    ` preserveAspectRatio="none" href="${escapeXml(href)}"/>`
  );
}

/** The motor note centred in its cell, in the muted style, when there is no motor chart to draw. */
function motorNoteMarkup(
  note: string,
  box: { x: number; y: number; width: number; height: number },
  measure: Measure,
  theme: ChartTheme,
): string {
  const lines = wrapText(note, box.width, SECONDARY, measure);
  const top = box.y + Math.max(0, (box.height - lines.length * SECONDARY_LINE) / 2);
  return lines
    .map((line, index) =>
      textElement(
        line,
        box.x + (box.width - measure(line, SECONDARY)) / 2,
        baselineOf(top + index * SECONDARY_LINE, SECONDARY_LINE, SECONDARY),
        SECONDARY,
        theme.muted,
      ),
    )
    .join("");
}

/**
 * `data` and its charts as one A3 landscape page. Pure: the only thing it needs from a browser is
 * `measure`, the width of a piece of text in points. A missing vector chart draws nothing; a
 * missing heatmap image leaves its cell blank; the motor cell draws `data.motorNote` when the
 * caller has no motor chart for it.
 */
export function layoutVibrationsReport(
  data: VibrationsReportData,
  charts: VibrationsCharts,
  measure: Measure,
  theme: ChartTheme,
): string {
  const geometry = pageGeometry(data, measure);
  const stripTop = PAGE.margin.top + geometry.header.height + BLOCK_GAP;

  let body = geometry.header.markup(LEFT, PAGE.margin.top, theme);
  body += geometry.strip.markup(LEFT, stripTop, theme);

  headingsOf(data).forEach((heading, index) => {
    const column = geometry.columns[index % 3];
    const rowTop = geometry.columnTop + Math.floor(index / 3) * geometry.rowHeight;
    const chartTop = rowTop + geometry.headingHeight + CHART_GAP;
    const box = { x: column.x, y: chartTop, width: column.width, height: geometry.slots.cells[heading.chart].height };
    body += textLines(geometry.headings[index], column.x, rowTop, HEADING_LINE, HEADING, theme.text);
    const href = charts.svg[heading.chart as "polarAngle" | "speed" | "angular" | "motor"];
    if (href !== undefined) {
      body += nestChart(href, box);
    } else if (heading.chart === "motor" && data.motorNote !== null) {
      body += motorNoteMarkup(data.motorNote, box, measure, theme);
    } else if (heading.chart === "polarHeatmap" || heading.chart === "heatmap") {
      body += imageMarkup(charts.images[heading.chart], box);
    }
  });
  body += footerMarkup(data.footer, theme);

  return (
    `<svg xmlns="${SVG_NS}" width="${PAGE.width}" height="${PAGE.height}"` +
    ` viewBox="0 0 ${PAGE.width} ${PAGE.height}">` +
    `<rect x="0" y="0" width="${PAGE.width}" height="${PAGE.height}" fill="${PAGE_BACKGROUND}"/>${body}</svg>`
  );
}
