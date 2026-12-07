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
    heading: `Axis ${axis} frequency profile`,
    chart: {
      kind: "summed",
      summed: { freq_bins: [], psd: [], psd_x: [], psd_y: [], psd_z: [] },
      recommendation: null,
      peaks: null,
    },
    pickedShaper: null,
    spectrogram: null,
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

// The field and pick shapes below are the A3 report data's; the block layout itself is still the
// A4 one the A3 page replaces.
function dataOf(over: Partial<ReportData> = {}): ReportData {
  return {
    title: "Voron 2.4 belts",
    stem: "voron-2-4-belts",
    subtitle: "Resonance test · 5 Dec 2026, 12:00 · Voron · Klipper v0.13.0",
    settings: [
      { label: "Source", value: "Capture" },
      { label: "Created", value: "5 Dec 2026, 12:00" },
      { label: "Printer", value: "Voron" },
      { label: "Frequency range", value: "5 to 133 Hz" },
    ],
    motors: null,
    picks: [
      {
        axis: "X",
        context: "X · Balanced · Combined",
        pick: "EI at 54.6 Hz",
        details: "vibrations 0.0% · smoothing 0.100 mm · max accel 4500 mm/s² · ζ 0.100",
      },
      {
        axis: "Y",
        context: "Y · Balanced · adxl345",
        pick: "MZV at 48.2 Hz",
        details: "vibrations 0.0% · smoothing 0.100 mm · max accel 4500 mm/s² · ζ 0.100",
      },
    ],
    axes: [axisOf("X"), axisOf("Y")],
    footer: { left: "Wobblescope 0.1.0", right: "Exported 5 Dec 2026, 12:30" },
    explored: false,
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
    expect(texts(pages[pages.length - 1]).join(" ")).toContain(data.footer.left);
  });

  it("keeps an axis chart and its table on one page", () => {
    const data = dataOf();
    const { pages } = layoutReport(data, chartsFor(data, 430), measure, theme);

    const pageOf = (needle: string) => pages.findIndex((page) => page.includes(needle));
    const axisY = pageOf('id="chart-Y"');
    expect(axisY).toBeGreaterThan(pageOf('id="chart-X"'));
    expect(texts(pages[axisY])).toContain("Axis Y frequency profile");
    expect(texts(pages[axisY])).toContain("ZV-Y");
    expect(texts(pages[axisY])).toContain("3HUMP-Y");
  });

  it("wraps a settings value wider than the content width", () => {
    const value = "a printer with a very long description ".repeat(6).trim();
    const data = dataOf({ settings: [{ label: "Printer", value }] });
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

  it("puts the pages' text in one tall image whose height is the blocks plus the margins", () => {
    const data = dataOf();
    const { pages, image } = layoutReport(data, chartsFor(data), measure, theme);

    expect(image.width).toBe(PAGE.width);
    expect(texts(image.svg)).toEqual(pages.flatMap(texts));
    expect(parse(image.svg).documentElement.getAttribute("height")).toBe(String(image.height));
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
    });
    const { pages, image } = layoutReport(data, chartsFor(data), measure, theme);

    expect(pages).toHaveLength(1);
    expect(texts(pages[0])).toContain("No recommendation for this axis");
    expect(image.height).toBeLessThan(PAGE.height);
  });
});
