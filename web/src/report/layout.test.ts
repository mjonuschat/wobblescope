import { describe, expect, it } from "vitest";

import { DEFAULT_CHART_THEME } from "@mjonuschat/ui-kit/chartTheme";

import type { ReportAxis, ReportData, ShaperRow } from "./reportData";
import { type Measure, PAGE, type TextStyle, layoutReport } from "./layout";

/** Half the type size per character, so a test can predict every width. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;
const theme = DEFAULT_CHART_THEME;
const CONTENT_WIDTH = PAGE.width - 2 * PAGE.margin;

function chartOf(name: string, height: number): string {
  return (
    `<svg width="523" height="${height}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 523 ${height}">` +
    `<rect width="523" height="${height}" x="0" y="0" fill="none"></rect><path d="M0 0L10 10" id="${name}"></path></svg>`
  );
}

function rowOf(over: Partial<ShaperRow> = {}): ShaperRow {
  return {
    name: "ZV",
    freq: "54.6 Hz",
    vibrations: "4.2%",
    smoothing: "0.081 mm",
    maxAccel: "6700 mm/s²",
    picked: false,
    unfitted: false,
    ...over,
  };
}

function axisOf(axis: "X" | "Y", over: Partial<ReportAxis> = {}): ReportAxis {
  return {
    axis,
    title: `Axis ${axis}, adxl345`,
    chart: { kind: "summed", summed: { freq_bins: [], psd: [], psd_x: [], psd_y: [], psd_z: [] } },
    maxFreq: 200,
    rows: [
      rowOf({ name: `ZV-${axis}` }),
      rowOf({ name: `EI-${axis}`, picked: true }),
      rowOf({ name: `3HUMP-${axis}`, unfitted: true }),
    ],
    note: null,
    ...over,
  };
}

function dataOf(over: Partial<ReportData> = {}): ReportData {
  return {
    title: "Voron 2.4 belts",
    stem: "voron-2-4-belts",
    header: [
      { label: "Source", value: "Capture" },
      { label: "Created", value: "5 Dec 2026, 12:00" },
      { label: "Printer", value: "Voron" },
      { label: "Frequency range", value: "5 to 133 Hz" },
    ],
    changes: [{ label: "Max smoothing", value: "0.2 mm → 0.1 mm" }],
    profile: "Balanced",
    source: "Combined",
    picks: [
      { label: "X", value: "EI at 54.6 Hz, from all chips (a, b)" },
      { label: "Y", value: "MZV at 48.2 Hz, from adxl345" },
    ],
    axes: [axisOf("X"), axisOf("Y")],
    config: "[input_shaper]\nshaper_type_x: ei\nshaper_freq_x: 54.6",
    footer: "Wobblescope 0.1.0, exported 5 Dec 2026, 12:30",
    ...over,
  };
}

function chartsFor(data: ReportData, height = 220): string[] {
  return data.axes.map((axis) => chartOf(`chart-${axis.axis}`, height));
}

function parse(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

/** The page's own elements, leaving out everything inside a nested chart `<svg>`. */
function own(doc: Document, selector: string): Element[] {
  const root: Element = doc.documentElement;
  return [...doc.querySelectorAll(selector)].filter((el) => el.closest("svg") === root);
}

function texts(svg: string): string[] {
  return own(parse(svg), "text").map((el) => el.textContent ?? "");
}

function styleOf(el: Element): TextStyle {
  return {
    family: (el.getAttribute("font-family") ?? "").includes("Courier") ? "mono" : "sans",
    size: Number(el.getAttribute("font-size")),
    weight: el.getAttribute("font-weight") === "bold" ? "bold" : "normal",
  };
}

function monoTexts(svg: string): string[] {
  return own(parse(svg), "text")
    .filter((el) => styleOf(el).family === "mono")
    .map((el) => el.textContent ?? "");
}

/** The width left for text inside the config block's grey box, read back from its padding. */
function configInnerWidth(svg: string): number {
  const doc = parse(svg);
  const mono = own(doc, "text").find((el) => styleOf(el).family === "mono");
  if (!mono) throw new Error("no config text on this page");
  const textX = Number(mono.getAttribute("x"));
  const box = own(doc, "rect").find((rect) => {
    const x = Number(rect.getAttribute("x"));
    const width = Number(rect.getAttribute("width"));
    return width < PAGE.width && x <= textX && x + width >= textX;
  });
  if (!box) throw new Error("no config box on this page");
  const padding = textX - Number(box.getAttribute("x"));
  return Number(box.getAttribute("width")) - 2 * padding;
}

describe("layoutReport", () => {
  it("writes well formed SVG with escaped text", () => {
    const data = dataOf({ title: 'Voron <&>" test' });
    const { pages, image } = layoutReport(data, chartsFor(data), measure, theme);

    for (const page of pages) expect(parse(page).documentElement.getAttribute("width")).toBe(String(PAGE.width));
    expect(parse(image.svg).documentElement.getAttribute("width")).toBe(String(PAGE.width));
    expect(texts(pages[0])).toContain('Voron <&>" test');
  });

  it("starts with the title and ends with the footer", () => {
    const data = dataOf();
    const { pages } = layoutReport(data, chartsFor(data), measure, theme);

    expect(pages.length).toBeGreaterThanOrEqual(1);
    expect(texts(pages[0])).toContain(data.title);
    expect(texts(pages[pages.length - 1])).toContain(data.footer);
  });

  it("keeps an axis chart and its table on one page", () => {
    const data = dataOf();
    const { pages } = layoutReport(data, chartsFor(data, 430), measure, theme);

    const pageOf = (needle: string) => pages.findIndex((page) => page.includes(needle));
    const axisY = pageOf('id="chart-Y"');
    expect(axisY).toBeGreaterThan(pageOf('id="chart-X"'));
    expect(texts(pages[axisY])).toContain("Axis Y, adxl345");
    expect(texts(pages[axisY])).toContain("ZV-Y");
    expect(texts(pages[axisY])).toContain("3HUMP-Y");
  });

  it("splits the config between lines and loses none", () => {
    const lines = Array.from({ length: 120 }, (_, i) => `shaper_freq_${i}: 54.6`);
    const data = dataOf({ config: lines.join("\n") });
    const { pages } = layoutReport(data, chartsFor(data), measure, theme);

    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flatMap(monoTexts)).toEqual(lines);
  });

  it("wraps a header value wider than the content width", () => {
    const value = "a printer with a very long description ".repeat(6).trim();
    const data = dataOf({ header: [{ label: "Printer", value }] });
    const { pages } = layoutReport(data, chartsFor(data), measure, theme);

    const printed = pages.flatMap(texts).filter((text) => value.includes(text));
    expect(printed.length).toBeGreaterThan(1);
    expect(printed.join(" ")).toBe(value);
    for (const page of pages) {
      for (const el of own(parse(page), "text")) {
        expect(measure(el.textContent ?? "", styleOf(el))).toBeLessThanOrEqual(CONTENT_WIDTH);
      }
    }
  });

  it("breaks a long config line at the last space, or hard without one", () => {
    const spaced = "comment ".repeat(40).trim();
    const solid = "x".repeat(400);
    const data = dataOf({ config: `${spaced}\n${solid}`, axes: [] });
    const { pages } = layoutReport(data, [], measure, theme);

    const inner = configInnerWidth(pages[0]);
    const printed = pages.flatMap(monoTexts);
    const style: TextStyle = { family: "mono", size: 8, weight: "normal" };
    for (const line of printed) expect(measure(line, style)).toBeLessThanOrEqual(inner);

    const spacedLines = printed.filter((line) => line.startsWith("comment"));
    expect(spacedLines.join(" ")).toBe(spaced);
    for (const line of spacedLines.slice(0, -1)) expect(measure(`${line} comment`, style)).toBeGreaterThan(inner);

    const solidLines = printed.filter((line) => line.startsWith("x"));
    expect(solidLines.join("")).toBe(solid);
    for (const line of solidLines.slice(0, -1)) expect(measure(`${line}x`, style)).toBeGreaterThan(inner);
  });

  it("puts the pages' text in one tall image whose height is the blocks plus the margins", () => {
    const data = dataOf();
    const { pages, image } = layoutReport(data, chartsFor(data), measure, theme);

    expect(image.width).toBe(PAGE.width);
    expect(texts(image.svg)).toEqual(pages.flatMap(texts));
    expect(parse(image.svg).documentElement.getAttribute("height")).toBe(String(image.height));

    // No page slack: ten more config lines add ten line heights, however the pages break.
    const heightWith = (count: number) => {
      const config = Array.from({ length: count }, (_, i) => `shaper_freq_${i}: 54.6`).join("\n");
      const extended = dataOf({ config });
      return layoutReport(extended, chartsFor(extended), measure, theme).image.height;
    };
    const perLine = heightWith(6) - heightWith(5);
    expect(perLine).toBeGreaterThan(0);
    expect(heightWith(16) - heightWith(6)).toBeCloseTo(10 * perLine, 6);
  });

  it("marks the picked row and mutes the unfitted ones", () => {
    const data = dataOf({ axes: [axisOf("X")] });
    const { pages } = layoutReport(data, chartsFor(data), measure, theme);
    const doc = parse(pages[0]);

    const rowRects = own(doc, "rect").slice(1);
    const bandedRow = (name: string) => {
      const cell = own(doc, "text").find((el) => el.textContent === name);
      if (!cell) throw new Error(`no cell ${name}`);
      const baseline = Number(cell.getAttribute("y"));
      return rowRects.some((rect) => {
        const top = Number(rect.getAttribute("y"));
        const fill = rect.getAttribute("fill") ?? "none";
        return fill !== "none" && top <= baseline && top + Number(rect.getAttribute("height")) >= baseline;
      });
    };
    expect(bandedRow("EI-X")).toBe(true);
    expect(bandedRow("ZV-X")).toBe(false);

    const unfitted = own(doc, "text").find((el) => el.textContent === "3HUMP-X");
    expect(unfitted?.getAttribute("fill")).toBe(theme.muted);
  });

  it("lays out one axis without a recommendation", () => {
    const data = dataOf({
      axes: [axisOf("X", { rows: [], note: "No recommendation for this axis" })],
      changes: [],
    });
    const { pages, image } = layoutReport(data, chartsFor(data), measure, theme);

    expect(pages).toHaveLength(1);
    expect(texts(pages[0])).toContain("No recommendation for this axis");
    expect(image.height).toBeLessThan(PAGE.height);
  });
});
