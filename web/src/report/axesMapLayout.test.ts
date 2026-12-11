import { describe, expect, it } from "vitest";

import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";

import type { AxesMapAxisRow, AxesMapReportData } from "./axesMapData";
import { axesMapSlots, layoutAxesMapReport, type AxesMapCharts } from "./axesMapLayout";
import { BLOCK_GAP, PAGE, TABLE_ROW_LINE } from "./layout";
import { lightChartTheme } from "./lightTheme";
import type { Measure, TextStyle } from "./svgText";

/** Half the type size per character, so a test can predict every width. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;
const theme = lightChartTheme();

const LEFT = PAGE.margin.x;
const RIGHT = PAGE.width - PAGE.margin.x;

function axis(over: Partial<AxisMatch> = {}): AxisMatch {
  return {
    state: "measured",
    chip_axis: "X",
    negative: false,
    confidence: 0.95,
    tilt_deg: 1.7,
    peaks: [80, 2, 1],
    peak_velocity: 80,
    peak_time_s: 1,
    ...over,
  };
}

function resultOf(over: Partial<AxesMapResult> = {}): AxesMapResult {
  return {
    chip: "adxl345",
    state: "complete",
    map: "x, -z, y",
    configured_map: null,
    axes: [
      axis({ chip_axis: "X" }),
      axis({ chip_axis: "Z", negative: true, tilt_deg: 2.6, confidence: 1 }),
      axis({ state: "virtual", chip_axis: "Y", confidence: 0, tilt_deg: 0, peaks: [0, 0, 0], peak_velocity: 0 }),
    ],
    euler_deg: [90, 0, 0],
    rotation: [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    gravity: 9.812,
    noise: 120,
    noise_verdict: "Fine",
    quality: { status: "Ok", messages: [] },
    config_check: "does_not_match",
    curves: [0, 1, 2].map(() => ({
      t: [0, 0.1],
      velocity: [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    })) as AxesMapResult["curves"],
    core_version: "0.1.0",
    ...over,
  };
}

const ROWS: AxesMapAxisRow[] = [
  { axis: "X", chipAxis: "x", state: "Measured", confidence: "100%", tilt: "1.7°" },
  { axis: "Y", chipAxis: "-z", state: "Measured", confidence: "100%", tilt: "2.6°" },
  { axis: "Z", chipAxis: "y", state: "Inferred", confidence: "–", tilt: "–" },
];

function dataOf(over: Partial<AxesMapReportData> = {}): AxesMapReportData {
  return {
    title: "test-20261121T024151Z",
    stem: "test-20261121T024151Z",
    subtitle: "Axes map calibration · 2026-11-20 18:41 · buster · Klipper v0.13.0-827",
    settings: [
      { label: "Speed", value: "80 mm/s" },
      { label: "Acceleration", value: "1500 mm/s²" },
      { label: "Probe point", value: "X 135.5, Y 139, Z 20" },
      { label: "Chip", value: "lis2dw ebb36" },
      { label: "Mounted on", value: "Toolhead" },
      { label: "Type", value: "lis2dw" },
    ],
    detected: "x, -z, y",
    configured: { map: "x, y, z", note: "differs from the detected map" },
    quality: { word: "Good", tone: "ok" },
    rows: ROWS,
    result: resultOf(),
    footer: { left: "Wobblescope 0.4.5", right: "Exported 2026-12-11 04:00" },
    ...over,
  };
}

function svgOf(size: { width: number; height: number }): string {
  return (
    `<svg width="${size.width}" height="${size.height}" xmlns="http://www.w3.org/2000/svg"` +
    ` viewBox="0 0 ${size.width} ${size.height}"><rect width="8" height="8"/></svg>`
  );
}

function chartsFor(data: AxesMapReportData, over: Partial<AxesMapCharts> = {}): AxesMapCharts {
  const slots = axesMapSlots(data, measure);
  return {
    movement: svgOf(slots.movement),
    orientation: slots.orientation > 0 ? svgOf({ width: slots.orientation, height: slots.orientation }) : null,
    ...over,
  };
}

function render(data: AxesMapReportData, charts?: AxesMapCharts): string {
  return layoutAxesMapReport(data, charts ?? chartsFor(data), measure, theme);
}

function parse(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(doc.querySelector("parsererror")).toBeNull();
  return doc;
}

/** The page's own elements, leaving out everything inside a nested chart `<svg>`. */
function own(svg: string, selector: string): Element[] {
  const doc = parse(svg);
  const root: Element = doc.documentElement;
  return [...doc.querySelectorAll(selector)].filter((el) => el.closest("svg") === root);
}

/** The nested `<svg>` elements the charts are placed in. */
function nestedCharts(svg: string): Element[] {
  return [...parse(svg).documentElement.children].filter((el) => el.tagName === "svg");
}

function styleOf(el: Element): TextStyle {
  return {
    family: (el.getAttribute("font-family") ?? "").includes("Courier") ? "mono" : "sans",
    size: Number(el.getAttribute("font-size")),
    weight: el.getAttribute("font-weight") === "bold" ? "bold" : "normal",
  };
}

/** Every text of the page, top to bottom and then left to right, as a reader meets them. */
function readingOrder(svg: string): string[] {
  return own(svg, "text")
    .map((el) => ({
      text: el.textContent ?? "",
      y: Number(el.getAttribute("y")),
      x: Number(el.getAttribute("x")),
    }))
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map((entry) => entry.text);
}

function textAt(svg: string, text: string): { x: number; y: number; el: Element } {
  const el = own(svg, "text").find((candidate) => candidate.textContent === text);
  if (!el) throw new Error(`no text ${text}`);
  return { x: Number(el.getAttribute("x")), y: Number(el.getAttribute("y")), el };
}

describe("axesMapSlots", () => {
  it("sizes the movement chart to the content width and the nested chart to match", () => {
    const data = dataOf();
    const slots = axesMapSlots(data, measure);
    const svg = render(data);

    expect(slots.movement.width).toBeCloseTo(RIGHT - LEFT, 5);

    const nested = nestedCharts(svg);
    const movement = nested.find(
      (el) =>
        Math.abs(Number(el.getAttribute("width")) - slots.movement.width) < 0.01 &&
        Math.abs(Number(el.getAttribute("height")) - slots.movement.height) < 0.01,
    );
    expect(movement, "no nested movement chart at the slot size").toBeDefined();
  });

  it("gives a square orientation slot that matches the nested chart, when there is a rotation", () => {
    const data = dataOf();
    const slots = axesMapSlots(data, measure);
    expect(slots.orientation).toBeGreaterThan(0);

    const svg = render(data);
    const nested = nestedCharts(svg);
    const orientation = nested.find(
      (el) =>
        Math.abs(Number(el.getAttribute("width")) - slots.orientation) < 0.01 &&
        Math.abs(Number(el.getAttribute("height")) - slots.orientation) < 0.01,
    );
    expect(orientation, "no nested orientation chart at the slot size").toBeDefined();
    expect(orientation!.getAttribute("width")).toBe(orientation!.getAttribute("height"));
  });

  it("gives an orientation slot of 0 without a rotation", () => {
    const data = dataOf({ result: resultOf({ rotation: null }) });
    const slots = axesMapSlots(data, measure);
    expect(slots.orientation).toBe(0);
  });

  it("gives the movement chart the whole lower band, minus the table's height, without a rotation", () => {
    const withRotation = axesMapSlots(dataOf(), measure);
    const withoutRotation = axesMapSlots(dataOf({ result: resultOf({ rotation: null }) }), measure);

    // Mirrors axesMapLayout.ts's own `HEADING_LINE` and `CHART_GAP`, not exported: with a rotation,
    // the band below the movement chart only reserves room for the orientation heading and the gap
    // before it (`bandOverhead`); without one, the table's full height is reserved instead.
    const HEADING_LINE = 17;
    const CHART_GAP = 2;
    const bandOverhead = BLOCK_GAP + HEADING_LINE + CHART_GAP;
    const tableHeight = HEADING_LINE + ROWS.length * TABLE_ROW_LINE;

    expect(withoutRotation.movement.height).toBeCloseTo(
      withRotation.movement.height + withRotation.orientation - (tableHeight - bandOverhead),
      5,
    );
  });

  it("keeps every axis table row above the footer and inside the page, without a rotation", () => {
    const data = dataOf({ result: resultOf({ rotation: null }) });
    const svg = render(data, chartsFor(data));
    const footerY = textAt(svg, data.footer.left).y;

    const cellTexts = new Set(ROWS.flatMap((row) => [row.axis, row.chipAxis, row.state, row.confidence, row.tilt]));
    const rowElements = own(svg, "text").filter((el) => cellTexts.has(el.textContent ?? ""));
    expect(rowElements.length).toBe(ROWS.length * 5);

    for (const el of rowElements) {
      const y = Number(el.getAttribute("y"));
      expect(y, `${el.textContent} runs into or past the footer`).toBeLessThan(footerY);
      expect(y).toBeLessThanOrEqual(PAGE.height - PAGE.margin.bottom);
    }
  });
});

describe("layoutAxesMapReport", () => {
  it("writes one well formed A3 landscape page with escaped text", () => {
    const data = dataOf({ title: 'Voron <&>" test' });
    const svg = render(data);
    const root = parse(svg).documentElement;

    expect(root.getAttribute("width")).toBe(String(PAGE.width));
    expect(root.getAttribute("height")).toBe(String(PAGE.height));
    expect(root.getAttribute("viewBox")).toBe(`0 0 ${PAGE.width} ${PAGE.height}`);
    expect(readingOrder(svg)).toContain('Voron <&>" test');
  });

  it("keeps every text inside the page margins and nothing below ten points", () => {
    const svg = render(dataOf());

    for (const el of own(svg, "text")) {
      const width = measure(el.textContent ?? "", styleOf(el));
      const x = Number(el.getAttribute("x"));
      const y = Number(el.getAttribute("y"));
      const [start, end] = el.getAttribute("text-anchor") === "end" ? [x - width, x] : [x, x + width];
      expect(start).toBeGreaterThanOrEqual(LEFT - 0.01);
      expect(end).toBeLessThanOrEqual(RIGHT + 0.01);
      expect(y).toBeGreaterThanOrEqual(PAGE.margin.top);
      expect(y).toBeLessThanOrEqual(PAGE.height - PAGE.margin.bottom);
      expect(styleOf(el).size).toBeGreaterThanOrEqual(10);
    }
  });

  it("reads from the title down to the footer", () => {
    const data = dataOf();
    const svg = render(data);
    const order = readingOrder(svg);
    const at = (text: string) => {
      const index = order.indexOf(text);
      expect(index, `no text ${text}`).toBeGreaterThanOrEqual(0);
      return index;
    };

    expect(at(data.title)).toBeLessThan(at(data.subtitle));
    expect(at(data.subtitle)).toBeLessThan(at("Speed"));
    expect(at("Speed")).toBeLessThan(at("Detected map"));
    expect(at("Detected map")).toBeLessThan(at("Configured map"));
    expect(at("Configured map")).toBeLessThan(at("Detection quality"));
    expect(at("Detection quality")).toBeLessThan(at("Movement sequence"));
    expect(at("Movement sequence")).toBeLessThan(at("Chip orientation"));
    expect(at("Chip orientation")).toBeLessThan(at("Machine axis"));
    expect(at("Machine axis")).toBeLessThan(at("X"));
    expect(at("X")).toBeLessThan(at(data.footer.left));
    expect(order[order.length - 1]).toBe(data.footer.right);
  });

  it("spans the movement chart the full content width", () => {
    const svg = render(dataOf());
    const nested = nestedCharts(svg);
    const movement = nested.find((el) => Math.abs(Number(el.getAttribute("width")) - (RIGHT - LEFT)) < 0.01);
    expect(movement, "no full-width nested movement chart").toBeDefined();
  });

  it("puts 'Chip orientation' and the table's header row on the same baseline, the table to its right", () => {
    const svg = render(dataOf());
    const heading = textAt(svg, "Chip orientation");
    const head = textAt(svg, "Machine axis");

    expect(head.y).toBe(heading.y);
    expect(head.x).toBeGreaterThan(heading.x);
  });

  it("shows the detection quality as plain text, like belts' mechanical health, without a dot or tone colour", () => {
    const svg = render(dataOf({ quality: { word: "Good", tone: "ok" } }));
    expect(own(svg, "circle")).toHaveLength(0);
    expect(textAt(svg, "Good").el.getAttribute("fill")).toBe(theme.text);
  });

  it("sets the table's header row and values in the report's sans, not monospace", () => {
    const svg = render(dataOf());
    const head = styleOf(textAt(svg, "Machine axis").el);
    expect(head).toEqual({ family: "sans", size: 12, weight: "bold" });

    const machineAxisValue = styleOf(textAt(svg, "X").el);
    const chipAxisValue = styleOf(textAt(svg, "x").el);
    expect(machineAxisValue).toEqual({ family: "sans", size: 12, weight: "normal" });
    expect(chipAxisValue).toEqual({ family: "sans", size: 12, weight: "normal" });
  });

  it("sets the strip's detected and configured maps in the report's sans, not monospace", () => {
    const svg = render(dataOf());
    const detected = styleOf(textAt(svg, "x, -z, y").el);
    const configured = styleOf(textAt(svg, "x, y, z").el);
    expect(detected).toEqual({ family: "sans", size: 16, weight: "bold" });
    expect(configured).toEqual({ family: "sans", size: 16, weight: "bold" });
  });

  it("starts the table at the left margin and spans the content width without a rotation", () => {
    const data = dataOf({ result: resultOf({ rotation: null }) });
    const svg = render(data, chartsFor(data));
    const order = readingOrder(svg);

    expect(order).not.toContain("Chip orientation");
    const withOrientation = render(dataOf());
    const headNarrow = textAt(withOrientation, "Machine axis");
    const headFull = textAt(svg, "Machine axis");
    expect(headFull.x).toBeLessThan(headNarrow.x);
    expect(headFull.x - LEFT).toBeLessThan(10);
  });

  it("draws the configured note when present and omits it when null", () => {
    const withNote = render(dataOf({ configured: { map: "x, y, z", note: "differs from the detected map" } }));
    expect(readingOrder(withNote)).toContain("differs from the detected map");

    const withoutNote = render(dataOf({ configured: { map: "x, y, z", note: null } }));
    expect(readingOrder(withoutNote)).not.toContain("differs from the detected map");
  });

  it("draws 'not determined' in the detected entry", () => {
    const svg = render(dataOf({ detected: "not determined" }));
    expect(readingOrder(svg)).toContain("not determined");
  });

  it("wraps a 120-character configured note inside its strip entry without overlapping its neighbours", () => {
    const note =
      "This note explains at some length why the configured map differs from what detection actually" +
      " found on this particular chip, wrapping onto more than a single line of this width here";
    expect(note.length).toBeGreaterThanOrEqual(120);
    const data = dataOf({ configured: { map: "x, y, z", note } });
    const svg = render(data);

    const detectedX = textAt(svg, "Detected map").x;
    const qualityX = textAt(svg, "Detection quality").x;
    const valueY = textAt(svg, "x, y, z").y;

    const fragments = own(svg, "text").filter((el) => {
      const x = Number(el.getAttribute("x"));
      const y = Number(el.getAttribute("y"));
      return x > detectedX && x < qualityX && y > valueY && y < valueY + 100;
    });
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.map((el) => el.textContent).join(" ")).toBe(note);
    for (const el of fragments) {
      const x = Number(el.getAttribute("x"));
      const width = measure(el.textContent ?? "", styleOf(el));
      expect(x).toBeGreaterThan(detectedX);
      expect(x + width).toBeLessThanOrEqual(qualityX);
    }
  });

  it("aligns the Chip value with the settings grid's first column", () => {
    const svg = render(dataOf());
    const speed = textAt(svg, "Speed");
    const speedValue = textAt(svg, "80 mm/s");
    const chip = textAt(svg, "Chip");
    const chipValue = textAt(svg, "lis2dw ebb36");

    expect(chip.x).toBe(speed.x);
    expect(chipValue.x).toBe(speedValue.x);
  });

  it("escapes every user string", () => {
    const data = dataOf({
      title: "A & B <chip>",
      configured: { map: "x, y, z", note: 'it "differs" & more' },
    });
    const svg = render(data);

    expect(svg).not.toContain("A & B <chip>");
    expect(svg).toContain("A &amp; B &lt;chip&gt;");
    expect(svg).toContain("&quot;differs&quot;");
  });
});
