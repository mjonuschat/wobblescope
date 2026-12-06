import { chartSvg } from "./chartSvg";
import { reportFileName, type ReportFormat } from "./fileName";
import { layoutReport, PAGE, type ReportLayout } from "./layout";
import { lightChartTheme } from "./lightTheme";
import type { ReportData } from "./reportData";
import { FAMILY_STACKS, type Measure, type TextStyle } from "./svgText";
import { toWinAnsi } from "./winAnsi";

/** The chart size the layout was designed around. */
const CHART_SIZE = { width: 523, height: 260 };

const NO_CANVAS_CONTEXT = "a 2D canvas context is not available";

/** The scale the PNG is rendered at, so text stays sharp in forum previews. */
const PNG_SCALE = 2;

function fontOf(style: TextStyle): string {
  const weight = style.weight === "bold" ? "bold " : "";
  return `${weight}${style.size}px ${FAMILY_STACKS[style.family]}`;
}

/** A canvas 2D context's `measureText`, set to each style as it is asked for; the canvas is never attached. */
function createMeasure(): Measure {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error(NO_CANVAS_CONTEXT);
  return (text, style) => {
    context.font = fontOf(style);
    return context.measureText(text).width;
  };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("the report image failed to load"));
    image.src = url;
  });
}

function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = name;
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** The layout's tall image, rasterised at `PNG_SCALE` onto a white canvas, and downloaded as a PNG. */
async function exportPng(layout: ReportLayout, name: string): Promise<void> {
  const svgUrl = URL.createObjectURL(new Blob([layout.image.svg], { type: "image/svg+xml" }));
  try {
    const image = await loadImage(svgUrl);
    const canvas = document.createElement("canvas");
    canvas.width = layout.image.width * PNG_SCALE;
    canvas.height = layout.image.height * PNG_SCALE;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(NO_CANVAS_CONTEXT);
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("the report image failed to encode as PNG");
    downloadBlob(blob, name);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}

/** The ECharts SSR output has a `<style>` for `:hover` rules the PDF never shows; svg2pdf.js does not need it. */
function stripStyleElements(root: Element): void {
  for (const style of Array.from(root.querySelectorAll("style"))) style.remove();
}

/**
 * Folds every `text`/`tspan` text node to what jsPDF's built-in fonts can encode. svg2pdf.js
 * resolves our font stack to a standard WinAnsi (cp1252) font, and jsPDF re-encodes an entire
 * string as UCS-2 mojibake if even one character in it is unmappable, so this runs over the
 * whole page before conversion rather than relying on each piece of text staying inside cp1252.
 */
function foldToWinAnsi(root: Element): void {
  for (const element of Array.from(root.querySelectorAll("text, tspan"))) {
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE && node.textContent) node.textContent = toWinAnsi(node.textContent);
    }
  }
}

/** The layout's pages, each converted to a vector A4 page of a jsPDF document, and downloaded as a PDF. */
async function exportPdf(layout: ReportLayout, name: string): Promise<void> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const parser = new DOMParser();
  for (const [index, page] of layout.pages.entries()) {
    if (index > 0) doc.addPage();
    const parsed = parser.parseFromString(page, "image/svg+xml");
    stripStyleElements(parsed.documentElement);
    foldToWinAnsi(parsed.documentElement);
    await svg2pdf(parsed.documentElement, doc, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  }
  doc.save(name);
}

/** Renders `data` as a report and downloads it as `format`. Lazy-loaded, so jsPDF never loads with the app. */
export async function exportReport(data: ReportData, format: ReportFormat, exportedAt: Date): Promise<void> {
  const theme = lightChartTheme();
  const measure = createMeasure();
  const charts = data.axes.map((axis) => chartSvg(axis.chart, axis.maxFreq, theme, CHART_SIZE));
  const layout = layoutReport(data, charts, measure, theme);
  const name = reportFileName(data.stem, format, exportedAt);
  if (format === "png") await exportPng(layout, name);
  else await exportPdf(layout, name);
}
