import type { EChartsCoreOption } from "echarts/core";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";

import { getAnalysisClient } from "@/analysis/client";
import { PAIR_LETTERS } from "@/components/charts/beltOptions";
import { CHART_PARTS } from "@/components/charts/register";
import type { ChartTheme } from "@mjonuschat/ui-kit/chartTheme";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import type { AxesMapReportData } from "./axesMapData";
import { axesMapSlots, layoutAxesMapReport, type AxesMapCharts } from "./axesMapLayout";
import type { BeltsReportData } from "./beltsData";
import { beltsSlots, layoutBeltsReport, type BeltsCharts } from "./beltsLayout";
import { chartSvg, svgFromOption } from "./chartSvg";
import { reportFileName, type ReportFormat } from "./fileName";
import { chartSlots, type ColumnCharts, layoutReport, PAGE } from "./layout";
import { lightChartTheme } from "./lightTheme";
import { orientationSvg, printMovementOption } from "./printAxesMap";
import { printBeltsOption } from "./printBelts";
import { printSpectrogramOption } from "./printSpectrogram";
import { printVibrationsOption } from "./printVibrations";
import type { ReportAxis, ReportData } from "./reportData";
import { layoutVibrationsReport, vibrationsSlots, type VibrationsCharts } from "./vibrationsLayout";
import type { VibrationsReportData } from "./vibrationsData";
import { FAMILY_STACKS, type Measure, SVG_NS, type TextStyle } from "./svgText";
import { toWinAnsi } from "./winAnsi";

/** The off-screen spectrogram is drawn to a canvas, so this module needs the canvas renderer; the app's own charts register it too. */
echarts.use([CanvasRenderer, ...CHART_PARTS]);

const NO_CANVAS_CONTEXT = "a 2D canvas context is not available";
const SPECTROGRAM_FAILURE = "The spectrogram could not be made";
const RENDERING_CHARTS_PROGRESS = "Rendering the charts…";

/** The page at 250 dpi: 4134 x 2923 px. 300 dpi would exceed the canvas size iPhone Safari allows. */
const PNG_WIDTH = 4134;
const PNG_HEIGHT = 2923;
const PNG_SCALE = PNG_WIDTH / PAGE.width;

/**
 * How much sharper than its slot a spectrogram's rasterised image is, so the option's point-sized
 * fonts come out at their real size once the image is drawn back into the slot (a canvas twice
 * the slot's logical size draws fonts at half their intended size once scaled back down). This is
 * `getDataURL`'s own `pixelRatio`, not the renderer's `devicePixelRatio` set at `init` (see
 * `canvasPng`): it must stay above `SPECTROGRAM_INIT_DPR` for every heatmap to paint.
 */
const SPECTROGRAM_SCALE = 2;

/**
 * The off-screen renderer's own pixel ratio, deliberately lower than `SPECTROGRAM_SCALE`: a
 * heatmap of tens of thousands of cells only paints every cell in one synchronous pass when
 * `getDataURL`'s `pixelRatio` is above this (see `canvasPng`).
 */
const SPECTROGRAM_INIT_DPR = 1;

/**
 * Fails the export rather than let a heatmap paint only in part: `canvasPng` depends
 * on the capture ratio staying above the renderer's own, and an ECharts or zrender upgrade that
 * changed either one could bring the half-painted spectrogram back unnoticed.
 */
export function assertSpectrogramScale(scale: number, initDpr: number): void {
  if (scale <= initDpr) {
    throw new Error(
      `the spectrogram would be painted only in part: its capture ratio (${scale}) must stay above the ` +
        `renderer's own (${initDpr})`,
    );
  }
}

assertSpectrogramScale(SPECTROGRAM_SCALE, SPECTROGRAM_INIT_DPR);

/** Where a report's data comes from: the session's own samples, or a saved result's. */
export interface ReportSource {
  sessionId: string;
  /** A saved result to fetch the samples from; `sessionId` is then only the cache key. */
  resultId?: string;
  meta: SessionMeta;
}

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

/** The page, rasterised onto a white 4134 x 2923 canvas, and downloaded as a PNG. */
async function exportPng(page: string, name: string): Promise<void> {
  const svgUrl = URL.createObjectURL(new Blob([page], { type: "image/svg+xml" }));
  try {
    const image = await loadImage(svgUrl);
    const canvas = document.createElement("canvas");
    canvas.width = PNG_WIDTH;
    canvas.height = PNG_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(NO_CANVAS_CONTEXT);
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(PNG_SCALE, PNG_SCALE);
    context.drawImage(image, 0, 0, PAGE.width, PAGE.height);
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

/** The ASCII letter jsPDF's built-in Symbol font draws as each letter of `PAIR_LETTERS`, in order. */
const SYMBOL_ASCII = "abgdezhqiklmnxoprstufcyw";

/** The ASCII letter jsPDF's built-in Symbol font draws as each Greek letter the report uses. */
const GREEK_AS_SYMBOL: Record<string, string> = Object.fromEntries(
  [...PAIR_LETTERS].map((letter, index) => [letter, SYMBOL_ASCII[index]]),
);
const HAS_GREEK = new RegExp(`[${PAIR_LETTERS}]`);
const GREEK_SPLIT = new RegExp(`([${PAIR_LETTERS}])`);

/**
 * `toWinAnsi` folds every Greek letter in `PAIR_LETTERS` to "?", since WinAnsi cannot encode them.
 * This instead splits each occurrence into its own `<tspan font-family="symbol">`, holding the
 * ASCII letter that jsPDF's built-in Symbol font draws as that Greek letter, so the PDF keeps the
 * letter instead of losing it to the fold. Runs before `foldToWinAnsi`, which then passes the
 * ASCII letters inside those `tspan`s through unchanged.
 */
export function wrapGreekForPdf(root: Element): void {
  for (const element of Array.from(root.querySelectorAll("text, tspan"))) {
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent || !HAS_GREEK.test(node.textContent)) continue;
      const document_ = element.ownerDocument;
      const replacement = document_.createDocumentFragment();
      for (const part of node.textContent.split(GREEK_SPLIT)) {
        if (part === "") continue;
        const letter = GREEK_AS_SYMBOL[part];
        if (letter === undefined) {
          replacement.append(document_.createTextNode(part));
          continue;
        }
        const tspan = document_.createElementNS(SVG_NS, "tspan");
        // svg2pdf.js resolves this lower-case spelling to jsPDF's built-in Symbol font, not the
        // title-case SVG-spec spelling.
        tspan.setAttribute("font-family", "symbol");
        // jsPDF's Symbol font has no bold style, only normal; without this reset, bold inherited
        // from a heading or pick line would leave `symbol` with no matching style and svg2pdf.js
        // would fall through to a font with no Greek letter there.
        tspan.setAttribute("font-weight", "normal");
        tspan.textContent = letter;
        replacement.append(tspan);
      }
      element.replaceChild(replacement, node);
    }
  }
}

/** The page, converted to the single vector A3 landscape page of a jsPDF document, and downloaded. */
async function exportPdf(
  page: string,
  name: string,
  title: string,
  subject = "Wobblescope resonance report",
): Promise<void> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import("jspdf"), import("svg2pdf.js")]);
  const doc = new jsPDF({ unit: "pt", format: "a3", orientation: "landscape" });
  doc.setProperties({ title, subject });
  doc.setLanguage("en");
  const parsed = new DOMParser().parseFromString(page, "image/svg+xml");
  stripStyleElements(parsed.documentElement);
  wrapGreekForPdf(parsed.documentElement);
  foldToWinAnsi(parsed.documentElement);
  await svg2pdf(parsed.documentElement, doc, { x: 0, y: 0, width: PAGE.width, height: PAGE.height });
  doc.save(name);
}

/**
 * `option` drawn on an off-screen canvas sized to `slot` (so its point-sized fonts land at their
 * real size), as a PNG data URL. Both the resonance spectrograms and the vibrations heatmaps
 * come through here.
 *
 * A heatmap this large (tens of thousands of cells, one `Rect` each) is not painted onto the
 * canvas in one pass: zrender's canvas painter budgets 15ms of painting per animation frame for
 * any layer it treats as incremental, and a heatmap's cells default to incremental regardless of
 * the series' own `progressive: 0` (an ECharts quirk: `HeatmapView`'s plain, non-progressive
 * render path still calls `getIncrementalId` without an explicit `false`, whose
 * `retrieve2(undefined, true)` default treats the omission as `true`). Neither `rendered` nor
 * `finished` waits for that painting: zrender fires `rendered` once, synchronously, right after
 * the *first* 15ms slice, while the rest of the cells paint across further animation frames that
 * nothing here is told about; a tab backgrounding this off-screen `<div>` (likely, since it sits
 * at `left:-10000px`) only widens the gap between the first slice and the rest. That is why
 * capturing on `rendered`, even after a settle delay, cut the heatmap off at a different point
 * each export: the amount one slice paints before the event fires is a timing accident.
 *
 * `getDataURL`'s `pixelRatio`, when it is above the renderer's own `devicePixelRatio` set at
 * `init`, takes a different, synchronous path in zrender's `Painter.getRenderedCanvas`: it reads
 * the complete, already-built display list directly and paints every element in one blocking
 * loop, bypassing the incremental per-layer cursor (and its 15ms budget) entirely. Since ECharts'
 * own series building (not zrender's painting) already runs fully synchronously within
 * `setOption` when `progressive: 0`, every cell already exists by the time `setOption` returns;
 * this only has to force zrender to paint all of them now instead of a slice now and the rest
 * later. `SPECTROGRAM_INIT_DPR` (the `init` ratio) stays strictly below `SPECTROGRAM_SCALE` (the
 * `getDataURL` ratio) so this path is always taken.
 */
function canvasPng(option: EChartsCoreOption, slot: { width: number; height: number }): string {
  const div = document.createElement("div");
  div.style.cssText = `position:fixed;left:-10000px;top:0;width:${slot.width}px;height:${slot.height}px`;
  document.body.append(div);
  const instance = echarts.init(div, null, {
    renderer: "canvas",
    width: slot.width,
    height: slot.height,
    devicePixelRatio: SPECTROGRAM_INIT_DPR,
  });
  try {
    instance.setOption(option);
    return instance.getDataURL({ type: "png", backgroundColor: "#fff", pixelRatio: SPECTROGRAM_SCALE });
  } finally {
    instance.dispose();
    div.remove();
  }
}

/**
 * `axis`' spectrogram image, fetched through the analysis client the page's Spectrogram panel
 * uses (so a map it already made comes from the query cache) and rasterised to fill `slot`. A
 * failure becomes the page's failure text, so the rest of the report still writes.
 */
async function spectrogramChart(
  axis: ReportAxis,
  slot: { width: number; height: number },
  theme: ChartTheme,
  source: ReportSource,
  onProgress?: (text: string) => void,
): Promise<ColumnCharts["spectrogram"]> {
  if (axis.spectrogram === null) return null;
  onProgress?.(`Computing spectrogram ${axis.axis}…`);
  try {
    const spectrogram = await getAnalysisClient().spectrogram({
      sessionId: source.sessionId,
      resultId: source.resultId,
      meta: source.meta,
      axis: axis.axis,
      chip: axis.spectrogram.chip,
      point: axis.spectrogram.point,
      maxFreq: axis.maxFreq,
    });
    const option = printSpectrogramOption(spectrogram, axis.spectrogram.peaks, axis.maxFreq, theme, slot);
    const href = canvasPng(option, slot);
    return { href };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { error: `${SPECTROGRAM_FAILURE}: ${message}` };
  }
}

/**
 * Renders `data` as a report and downloads it as `format`. Lazy-loaded, so jsPDF never loads with
 * the app. `onProgress` is called once per axis while its spectrogram is being computed.
 */
export async function exportReport(
  data: ReportData,
  format: ReportFormat,
  exportedAt: Date,
  source: ReportSource,
  onProgress?: (text: string) => void,
): Promise<void> {
  const theme = lightChartTheme();
  const measure = createMeasure();
  const slots = chartSlots(data, measure);
  const charts: ColumnCharts[] = [];
  for (const axis of data.axes) {
    const psd = chartSvg(axis, theme, slots.psd);
    const spectrogram = await spectrogramChart(axis, slots.spectrogram, theme, source, onProgress);
    charts.push({ psd, spectrogram });
  }
  const page = layoutReport(data, charts, measure, theme);
  const name = reportFileName(data.stem, format, exportedAt);
  if (format === "png") await exportPng(page, name);
  else await exportPdf(page, name, data.title);
}

/**
 * Renders `data` as a belts comparison report and downloads it as `format`. Lazy-loaded, so
 * jsPDF never loads with the app. Both charts render through ECharts' SSR SVG renderer.
 */
export async function exportBeltsReport(
  data: BeltsReportData,
  format: ReportFormat,
  exportedAt: Date,
  onProgress?: (text: string) => void,
): Promise<void> {
  const theme = lightChartTheme();
  const measure = createMeasure();
  const slots = beltsSlots(data, measure);
  onProgress?.(RENDERING_CHARTS_PROGRESS);
  const charts: BeltsCharts = {
    profile: svgFromOption(printBeltsOption("profile", data, theme, slots.profile), slots.profile),
    cross: svgFromOption(printBeltsOption("cross", data, theme, slots.cross), slots.cross),
  };
  const page = layoutBeltsReport(data, charts, measure, theme);
  const name = reportFileName(data.stem, format, exportedAt);
  if (format === "png") await exportPng(page, name);
  else await exportPdf(page, name, data.title, "Wobblescope belts comparison report");
}

/**
 * Renders `data` as an axes map report and downloads it as `format`. Lazy-loaded, so jsPDF
 * never loads with the app. The movement chart renders through ECharts' SSR SVG renderer; the
 * chip orientation view is a hand-drawn SVG, not an ECharts option, so it is rendered without
 * `svgFromOption`. There is no orientation view to render when the result has no rotation.
 */
export async function exportAxesMapReport(
  data: AxesMapReportData,
  format: ReportFormat,
  exportedAt: Date,
  onProgress?: (text: string) => void,
): Promise<void> {
  const theme = lightChartTheme();
  const measure = createMeasure();
  const slots = axesMapSlots(data, measure);
  onProgress?.(RENDERING_CHARTS_PROGRESS);
  const charts: AxesMapCharts = {
    movement: svgFromOption(printMovementOption(data, theme, slots.movement), slots.movement),
    orientation: orientationSvg(data, theme, slots.orientation),
  };
  const page = layoutAxesMapReport(data, charts, measure, theme);
  const name = reportFileName(data.stem, format, exportedAt);
  if (format === "png") await exportPng(page, name);
  else await exportPdf(page, name, data.title, "Wobblescope axes map report");
}

/**
 * Renders `data` as a vibrations profile report and downloads it as `format`. Lazy-loaded, so
 * jsPDF never loads with the app. The four vector charts render through ECharts' SSR SVG
 * renderer; the two heatmaps are bitmaps drawn from a canvas (see `canvasPng`) and embedded as
 * images. The motor chart is drawn only when the shown result has a motor profile; otherwise the
 * layout draws `data.motorNote` in its cell.
 */
export async function exportVibrationsReport(
  data: VibrationsReportData,
  format: ReportFormat,
  exportedAt: Date,
  onProgress?: (text: string) => void,
): Promise<void> {
  const theme = lightChartTheme();
  const measure = createMeasure();
  const slots = vibrationsSlots(data, measure);
  const svg: VibrationsCharts["svg"] = {};
  const vectors = ["polarAngle", "speed", "angular", "motor"] as const;
  for (const chart of vectors) {
    if (chart === "motor" && data.result.motor === null) continue;
    onProgress?.(RENDERING_CHARTS_PROGRESS);
    svg[chart] = svgFromOption(printVibrationsOption(chart, data, theme, slots.cells[chart]), slots.cells[chart]);
  }
  onProgress?.("Rendering the heatmaps…");
  const images: VibrationsCharts["images"] = {
    polarHeatmap: canvasPng(
      printVibrationsOption("polarHeatmap", data, theme, slots.cells.polarHeatmap),
      slots.cells.polarHeatmap,
    ),
    heatmap: canvasPng(printVibrationsOption("heatmap", data, theme, slots.cells.heatmap), slots.cells.heatmap),
  };
  const page = layoutVibrationsReport(data, { svg, images }, measure, theme);
  const name = reportFileName(data.stem, format, exportedAt);
  if (format === "png") await exportPng(page, name);
  else await exportPdf(page, name, data.title, "Wobblescope vibrations profile report");
}
