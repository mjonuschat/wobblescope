import { describe, expect, it } from "vitest";

import { vibrationsResult } from "@/test/vibrations";
import type { MotorTable } from "./reportData";
import { PAGE } from "./layout";
import { lightChartTheme } from "./lightTheme";
import { wrapText, type Measure, type TextStyle } from "./svgText";
import type { VibrationsReportData } from "./vibrationsData";
import { layoutVibrationsReport, vibrationsSlots, type VibrationsCharts } from "./vibrationsLayout";

/** Half the type size per character, so a test can predict every width. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;
const theme = lightChartTheme();

const LEFT = PAGE.margin.x;
const RIGHT = PAGE.width - PAGE.margin.x;

const MOTORS: MotorTable = {
  columns: [
    { key: "stepper", label: "Stepper" },
    { key: "driver", label: "Driver" },
    { key: "run_current", label: "Run" },
    { key: "hold_current", label: "Hold" },
    { key: "microsteps", label: "µsteps" },
  ],
  rows: [
    ["stepper_x", "tmc5160", "1.40 A", "1.00 A", "32"],
    ["stepper_y", "tmc5160", "1.40 A", "1.00 A", "32"],
  ],
  autotune: false,
};

function dataOf(over: Partial<VibrationsReportData> = {}): VibrationsReportData {
  return {
    title: "vibrations-20261207T101500Z",
    stem: "vibrations-20261207T101500Z",
    subtitle: "Vibrations profile · 2026-12-07 10:15 · buster · Klipper v0.13.0-827",
    settings: [
      { label: "Size", value: "100 mm" },
      { label: "Speed", value: "2 to 200 mm/s in 2 mm/s steps" },
      { label: "Kinematics", value: "CoreXY" },
      { label: "Acceleration", value: "3000 mm/s²" },
      { label: "Travel speed", value: "120 mm/s" },
      { label: "Z height", value: "20 mm" },
    ],
    chip: "adxl345",
    motors: MOTORS,
    speedRanges: [{ number: 1, text: "60.0 to 80.0 mm/s" }],
    angleRanges: [{ number: 1, text: "45 to 135°" }],
    result: vibrationsResult(),
    kinematics: "corexy",
    angularStep: null,
    maxFreq: 200,
    symmetry: "symmetry 87.7%",
    motorHeading: "Motor frequency profile (ω0 30 Hz, ζ 0.123)",
    motorNote: null,
    footer: { left: "Wobblescope 0.4.5", right: "Exported 2026-12-07 10:40" },
    ...over,
  };
}

function svgOf(size: { width: number; height: number }): string {
  return (
    `<svg width="${size.width}" height="${size.height}" xmlns="http://www.w3.org/2000/svg"` +
    ` viewBox="0 0 ${size.width} ${size.height}"><rect width="8" height="8"/></svg>`
  );
}

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

function chartsFor(data: VibrationsReportData, over: Partial<VibrationsCharts> = {}): VibrationsCharts {
  const slots = vibrationsSlots(data, measure);
  return {
    svg: {
      polarAngle: svgOf(slots.cells.polarAngle),
      speed: svgOf(slots.cells.speed),
      angular: svgOf(slots.cells.angular),
      motor: svgOf(slots.cells.motor),
      ...over.svg,
    },
    images: { polarHeatmap: PIXEL, heatmap: PIXEL, ...over.images },
    ...over,
  };
}

function render(data: VibrationsReportData, charts?: VibrationsCharts): string {
  return layoutVibrationsReport(data, charts ?? chartsFor(data), measure, theme);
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

/** The nested `<svg>` elements the vector charts are placed in. */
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

function boxesOf(svg: string): { text: string; x: number; y: number; right: number; size: number; fill: string }[] {
  return own(svg, "text").map((el) => {
    const text = el.textContent ?? "";
    const x = Number(el.getAttribute("x"));
    return {
      text,
      x,
      y: Number(el.getAttribute("y")),
      right: x + measure(text, styleOf(el)),
      size: styleOf(el).size,
      fill: el.getAttribute("fill") ?? "",
    };
  });
}

const HEADINGS = (data: VibrationsReportData): string[] => [
  `Polar angle energy profile (${data.symmetry})`,
  "Global speed energy profile",
  "Angular speed energy profiles",
  "Polar vibrations heatmap",
  "Vibrations heatmap",
  data.motorHeading,
];

describe("vibrationsSlots", () => {
  it("sizes every cell from the same geometry the page draws", () => {
    const data = dataOf();
    const slots = vibrationsSlots(data, measure);
    const svg = render(data);

    const nested = nestedCharts(svg);
    expect(nested).toHaveLength(4);
    const byId = new Map(nested.map((el) => [el.querySelector("rect")?.getAttribute("width"), el]));
    expect(byId.size).toBeGreaterThan(0);
    for (const chart of ["polarAngle", "speed", "angular", "motor"] as const) {
      const expected = slots.cells[chart];
      const found = nested.find(
        (el) =>
          Math.abs(Number(el.getAttribute("width")) - expected.width) < 0.01 &&
          Math.abs(Number(el.getAttribute("height")) - expected.height) < 0.01,
      );
      expect(found, `no nested chart at ${expected.width} x ${expected.height}`).toBeDefined();
    }
    for (const image of own(svg, "image")) {
      const expected = [slots.cells.polarHeatmap, slots.cells.heatmap].find(
        (size) =>
          Math.abs(Number(image.getAttribute("width")) - size.width) < 0.01 &&
          Math.abs(Number(image.getAttribute("height")) - size.height) < 0.01,
      );
      expect(expected, "image at an unexpected size").toBeDefined();
    }
  });

  it("follows 4 : 8 : 6 across the columns with equal gaps", () => {
    const slots = vibrationsSlots(dataOf(), measure);
    const { polarAngle: narrow, speed: wide, angular: last } = slots.cells;

    expect(wide.width / narrow.width).toBeCloseTo(8 / 4, 5);
    expect(last.width / wide.width).toBeCloseTo(6 / 8, 5);
    expect(slots.cells.polarHeatmap.width).toBeCloseTo(narrow.width, 5);
    expect(slots.cells.heatmap.width).toBeCloseTo(wide.width, 5);
    expect(slots.cells.motor.width).toBeCloseTo(last.width, 5);
  });

  it("gives the two rows equal height", () => {
    const slots = vibrationsSlots(dataOf(), measure);
    const heights = Object.values(slots.cells).map((size) => size.height);

    for (const height of heights) expect(height).toBeGreaterThan(0);
    for (const height of heights.slice(1)) expect(height).toBeCloseTo(heights[0], 5);
  });
});

describe("layoutVibrationsReport", () => {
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
    expect(at(data.subtitle)).toBeLessThan(at("Size"));
    expect(at("Size")).toBeLessThan(at("Recommended speed ranges"));
    expect(at("Recommended speed ranges")).toBeLessThan(at("Good angle ranges"));
    expect(at("Good angle ranges")).toBeLessThan(at("Polar angle energy profile"));
    const headings = ["Polar angle energy profile", ...HEADINGS(data).slice(1)].map(at);
    expect(headings).toEqual([...headings].sort((a, b) => a - b));
    expect(new Set(headings).size).toBe(headings.length);
    expect(at(HEADINGS(data)[5])).toBeLessThan(at(data.footer.left));
    expect(order[order.length - 1]).toBe(data.footer.right);
    expect(order).toContain("(symmetry 87.7%)");
  });

  it("draws the subtitle on one line and the Chip row below the settings grid", () => {
    const data = dataOf();
    const svg = render(data);

    expect(own(svg, "text").filter((el) => el.textContent === data.subtitle)).toHaveLength(1);
    const subtitle = textAt(svg, data.subtitle);
    expect(subtitle.y).toBeGreaterThan(textAt(svg, data.title).y);
    expect(subtitle.y).toBeLessThan(textAt(svg, "Size").y);

    const chip = textAt(svg, "Chip");
    expect(chip.x).toBe(textAt(svg, "Size").x);
    expect(chip.y).toBeGreaterThan(textAt(svg, "Travel speed").y);
    expect(textAt(svg, data.chip).y).toBe(chip.y);
    expect(textAt(svg, data.chip).y).toBeLessThan(textAt(svg, "Recommended speed ranges").y);
  });

  it("puts the motors table in the header with its missing-autotune note", () => {
    const svg = render(dataOf());

    const stepper = textAt(svg, "Stepper");
    expect(stepper.x).toBeGreaterThan(PAGE.width / 2);
    const note = textAt(svg, "TMC Autotune not detected");
    expect(note.y).toBeGreaterThan(textAt(svg, "stepper_y").y);
    expect(note.y).toBeLessThan(textAt(svg, "Recommended speed ranges").y);
  });

  it("leaves the motors block out without recorded motors", () => {
    const order = readingOrder(render(dataOf({ motors: null })));

    expect(order).not.toContain("Stepper");
    expect(order).not.toContain("TMC Autotune not detected");
  });

  it("draws each range with a green badge carrying its number", () => {
    const data = dataOf({
      speedRanges: [
        { number: 1, text: "12.0 to 40.0 mm/s" },
        { number: 2, text: "60.0 to 80.0 mm/s" },
      ],
      angleRanges: [
        { number: 1, text: "0 to 5°" },
        { number: 2, text: "79 to 92°" },
      ],
    });
    const svg = render(data);
    const badges = own(svg, "circle").filter((el) => el.getAttribute("fill") === theme.success);

    expect(badges).toHaveLength(4);
    for (const range of [...data.speedRanges, ...data.angleRanges]) {
      const label = textAt(svg, String(range.number));
      expect(label.el.getAttribute("fill")).toBe(theme.onFill(theme.success));
      const badge = badges.find(
        (el) =>
          Math.abs(Number(el.getAttribute("cx")) - label.x) < 12 &&
          Math.abs(Number(el.getAttribute("cy")) - label.y) < 12,
      );
      expect(badge, `no badge behind number ${range.number}`).toBeDefined();
      const values = own(svg, "text").filter((el) => (el.textContent ?? "").includes(range.text.split(" ")[0]));
      expect(values.length).toBeGreaterThan(0);
    }
  });

  it("says so on the strip when a list of ranges is empty", () => {
    const svg = render(dataOf({ speedRanges: [], angleRanges: [] }));
    const order = readingOrder(svg);

    expect(order).toContain("No recommended speed ranges were found.");
    expect(order).toContain("No good angle ranges were found.");
    expect(own(svg, "circle").filter((el) => el.getAttribute("fill") === theme.success)).toHaveLength(0);
  });

  it("wraps a long list of ranges onto further lines inside its own entry", () => {
    const data = dataOf({
      speedRanges: [{ number: 1, text: "12.0 to 40.0 mm/s" }],
      angleRanges: [
        { number: 1, text: "0 to 5°" },
        { number: 2, text: "79 to 92°" },
        { number: 3, text: "183 to 189°" },
        { number: 4, text: "259 to 275°" },
        { number: 5, text: "300 to 320°" },
        { number: 6, text: "330 to 345°" },
        { number: 7, text: "350 to 355°" },
        { number: 8, text: "356 to 359°" },
      ],
    });
    const svg = render(data);
    const angleX = textAt(svg, "Good angle ranges").x;
    const stripTop = textAt(svg, "Recommended speed ranges").y;
    const stripBottom = textAt(svg, "Polar angle energy profile").y;
    const strip = boxesOf(svg).filter((box) => box.y > stripTop && box.y < stripBottom);

    const speedSide = strip.filter((box) => box.x < angleX);
    const angleSide = strip.filter((box) => box.x >= angleX);
    expect(speedSide.length).toBeGreaterThan(0);
    expect(angleSide.length).toBeGreaterThan(0);
    for (const box of speedSide) expect(box.right).toBeLessThanOrEqual(angleX);
    for (const box of angleSide) {
      expect(box.x).toBeGreaterThanOrEqual(angleX);
      expect(box.right).toBeLessThanOrEqual(RIGHT + 0.01);
    }
    expect(new Set(angleSide.map((box) => Math.round(box.y * 100))).size).toBeGreaterThan(2);
  });

  it("aligns the Chip row with the settings grid's first column", () => {
    for (const chip of [
      "lis2dw ebb36",
      "All chips: alpha-accelerometer-with-a-very-long-name, beta-accelerometer-with-a-very-long-name" +
        " and gamma-accelerometer-with-a-very-long-name",
    ]) {
      const svg = render(dataOf({ chip }));
      const size = textAt(svg, "Size");
      const sizeValue = textAt(svg, "100 mm");
      const chipLabel = textAt(svg, "Chip");
      const chipValue = own(svg, "text").find(
        (el) =>
          (el.textContent ?? "") !== "" &&
          chip.includes(el.textContent ?? "\0") &&
          Number(el.getAttribute("y")) === chipLabel.y,
      );
      expect(chipValue, "no chip value on the Chip row").toBeDefined();

      expect(chipLabel.x).toBe(size.x);
      expect(Number(chipValue?.getAttribute("x"))).toBe(sizeValue.x);
    }
  });

  it("wraps a long chip list inside the settings width", () => {
    const chip =
      "All chips: alpha-accelerometer-with-a-very-long-name, beta-accelerometer-with-a-very-long-name" +
      " and gamma-accelerometer-with-a-very-long-name";
    expect(chip.length).toBeGreaterThanOrEqual(140);
    const data = dataOf({ chip });
    const svg = render(data);
    const stripTop = textAt(svg, "Recommended speed ranges").y;
    const header = boxesOf(svg).filter((box) => box.y < stripTop);

    const motorsLeft = Math.min(
      ...header.filter((box) => "Stepper".startsWith(box.text) && box.text !== "").map((box) => box.x),
    );
    const fragments = header.filter((box) => chip.includes(box.text) && box.text !== "" && box.text !== chip);
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.map((box) => box.text).join(" ")).toBe(chip);
    for (const box of fragments) expect(box.right).toBeLessThanOrEqual(motorsLeft);
  });

  it("wraps a long subtitle inside the left part above the settings grid", () => {
    const subtitle =
      "Vibrations profile · 2026-12-07 10:15:00 · buster · Klipper v0.13.0-827 · " +
      ["second printer", "with a very long name", "and more details", "that keep going", "into a second line"].join(
        " ",
      );
    expect(subtitle.length).toBeGreaterThanOrEqual(160);
    const data = dataOf({ subtitle });
    const svg = render(data);
    const stripTop = textAt(svg, "Recommended speed ranges").y;
    const header = boxesOf(svg).filter((box) => box.y < stripTop);

    const motorsLeft = Math.min(
      ...header.filter((box) => "Stepper".startsWith(box.text) && box.text !== "").map((box) => box.x),
    );
    const fragments = header.filter((box) => subtitle.includes(box.text) && box.text !== "" && box.text !== subtitle);
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.map((box) => box.text).join(" ")).toBe(subtitle);
    for (const box of fragments) expect(box.right).toBeLessThanOrEqual(motorsLeft);
    const settingsTop = textAt(svg, "Size").y;
    for (const box of fragments) expect(box.y).toBeLessThan(settingsTop);
  });

  it("draws the motor note in the muted colour instead of a chart when set", () => {
    // Long enough to wrap across the motor cell, so the test also exercises that layout.
    const motorNote = "No motor profile for all chips combined; the result is shown for one chip only";
    const data = dataOf({ motorNote, result: vibrationsResult({ motor: null }) });
    const slots = vibrationsSlots(data, measure);
    const charts: VibrationsCharts = {
      svg: {
        polarAngle: svgOf(slots.cells.polarAngle),
        speed: svgOf(slots.cells.speed),
        angular: svgOf(slots.cells.angular),
      },
      images: { polarHeatmap: PIXEL, heatmap: PIXEL },
    };
    const svg = render(data, charts);
    const expected = wrapText(
      motorNote,
      slots.cells.motor.width,
      { family: "sans", size: 12, weight: "normal" },
      measure,
    );

    expect(nestedCharts(svg)).toHaveLength(3);
    expect(expected.length).toBeGreaterThan(1);
    for (const line of expected) {
      expect(textAt(svg, line).el.getAttribute("fill")).toBe(theme.muted);
    }
    expect(textAt(svg, expected[0]).y).toBeGreaterThan(textAt(svg, "Vibrations heatmap").y);
  });

  it("names the symmetry in the polar angle heading and the motor heading from the data", () => {
    const data = dataOf();
    const svg = render(data);
    const order = readingOrder(svg);

    expect(order).toContain("Polar angle energy profile");
    expect(order).toContain(`(${data.symmetry})`);
    expect(order).toContain(data.motorHeading);
  });

  it("places the columns 4 : 8 : 6 with equal rows on the page", () => {
    const data = dataOf();
    const svg = render(data);
    const nested = nestedCharts(svg);
    const images = own(svg, "image");
    const placed = [...nested, ...images];

    expect(nested).toHaveLength(4);
    expect(images).toHaveLength(2);
    const leftX = placed.map((el) => Number(el.getAttribute("x")));
    expect(Math.min(...leftX)).toBeCloseTo(LEFT, 5);

    const tops = placed.map((el) => Number(el.getAttribute("y")));
    const rowTops = [...new Set(tops.map((top) => Math.round(top * 100)))].sort((a, b) => a - b);
    expect(rowTops).toHaveLength(2);
    const rowOf = (y: number) => (Math.abs(y * 100 - rowTops[0]) < Math.abs(y * 100 - rowTops[1]) ? 0 : 1);
    const heights = [0, 1].map((row) =>
      placed.filter((el) => rowOf(Number(el.getAttribute("y"))) === row).map((el) => Number(el.getAttribute("height"))),
    );
    expect(heights[0]).toHaveLength(3);
    expect(heights[1]).toHaveLength(3);
    for (const row of heights) {
      expect(row[0]).toBeGreaterThan(0);
      expect(row[1]).toBeCloseTo(row[0], 5);
      expect(row[2]).toBeCloseTo(row[0], 5);
    }
    expect(heights[1][0]).toBeCloseTo(heights[0][0], 5);
  });
});
