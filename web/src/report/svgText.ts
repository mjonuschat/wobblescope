/** The SVG namespace, for the markup the report writes and the elements it creates. */
export const SVG_NS = "http://www.w3.org/2000/svg";

/** A font the report writes with. The PDF gets Helvetica and Courier, which jsPDF has built in. */
export interface TextStyle {
  family: "sans" | "mono";
  size: number;
  weight: "normal" | "bold";
}

/** The width of `text` in points when set in `style`, measured by the caller (a canvas, in the app). */
export type Measure = (text: string, style: TextStyle) => number;

/** The font stacks the SVG names for each family, matching the PDF's built-in Helvetica and Courier. */
export const FAMILY_STACKS: Record<TextStyle["family"], string> = {
  sans: "Helvetica, Arial, sans-serif",
  mono: 'Courier, "Courier New", monospace',
};

/** The rule under a table head, as a share of the text colour on white. */
export const HEAD_RULE_ALPHA = 0.35;

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

export function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char]);
}

/** A coordinate with at most two decimals, so the markup stays short and stable. */
export function coord(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * One line of text, positioned by its baseline because `svg2pdf.js` does not follow
 * `dominant-baseline`. The style is written as presentation attributes, not CSS.
 */
export function textElement(
  text: string,
  x: number,
  baseline: number,
  style: TextStyle,
  fill: string,
  anchor: "start" | "end" = "start",
): string {
  const weight = style.weight === "bold" ? ' font-weight="bold"' : "";
  const alignment = anchor === "start" ? "" : ' text-anchor="end"';
  return (
    `<text x="${coord(x)}" y="${coord(baseline)}" font-family="${escapeXml(FAMILY_STACKS[style.family])}"` +
    ` font-size="${coord(style.size)}"${weight} fill="${fill}"${alignment}>${escapeXml(text)}</text>`
  );
}

/** Where a line of `style` sits in a box of `lineHeight`, leaving room for the descenders. */
export function baselineOf(top: number, lineHeight: number, style: TextStyle): number {
  return top + lineHeight - style.size * 0.3;
}

/** `texts` one line each, from `top` downwards, every line in a box `lineHeight` high. */
export function textLines(
  texts: string[],
  x: number,
  top: number,
  lineHeight: number,
  style: TextStyle,
  fill: string,
  anchor: "start" | "end" = "start",
): string {
  return texts
    .map((text, index) =>
      textElement(text, x, baselineOf(top + index * lineHeight, lineHeight, style), style, fill, anchor),
    )
    .join("");
}

/** The longest prefix of `text` that is at most `maxWidth` wide, at least one character. */
function fittingLength(text: string, maxWidth: number, style: TextStyle, measure: Measure): number {
  let low = 1;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(text.slice(0, middle), style) <= maxWidth) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * `text` broken into lines no wider than `maxWidth`, at the last space that still fits, or hard
 * at the limit for a run without one.
 */
export function wrapText(text: string, maxWidth: number, style: TextStyle, measure: Measure): string[] {
  const lines: string[] = [];
  let rest = text;
  while (measure(rest, style) > maxWidth) {
    const fits = fittingLength(rest, maxWidth, style, measure);
    const space = rest.slice(0, fits).lastIndexOf(" ");
    if (space > 0) {
      lines.push(rest.slice(0, space));
      rest = rest.slice(space + 1);
    } else {
      lines.push(rest.slice(0, fits));
      rest = rest.slice(fits);
    }
  }
  lines.push(rest);
  return lines;
}
