import { describe, expect, it } from "vitest";

import type { MotorTable, ReportAxis, ReportData, ShaperRow } from "./reportData";
import { chartSlots, type ColumnCharts, layoutReport, PAGE } from "./layout";
import { lightChartTheme } from "./lightTheme";
import type { Measure, TextStyle } from "./svgText";

/** Half the type size per character, so a test can predict every width. */
const measure: Measure = (text, style) => text.length * style.size * 0.5;
const theme = lightChartTheme();

const LEFT = PAGE.margin.x;
const RIGHT = PAGE.width - PAGE.margin.x;
const CONTENT_WIDTH = RIGHT - LEFT;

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

function rowOf(over: Partial<ShaperRow> = {}): ShaperRow {
  return {
    name: "zv",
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
    heading: `Axis ${axis} frequency profile (ω0 49.9 Hz, ζ 0.078)`,
    chart: {
      kind: "summed",
      summed: { freq_bins: [], psd: [], psd_x: [], psd_y: [], psd_z: [] },
      recommendation: null,
      peaks: null,
    },
    pickedShaper: "ei",
    spectrogram: { chip: "adxl345", point: 0, peaks: null },
    maxFreq: 200,
    rows: [
      rowOf({ name: `zv-${axis}` }),
      rowOf({ name: `ei-${axis}`, picked: true }),
      rowOf({ name: `3hump_ei-${axis}`, unfitted: true }),
    ],
    note: null,
    ...over,
  };
}

function dataOf(over: Partial<ReportData> = {}): ReportData {
  return {
    title: "test-20261121T072243Z",
    stem: "test-20261121T072243Z",
    subtitle: "Resonance test · 2026-11-20 23:22 · buster · Klipper v0.13.0-827",
    settings: [
      { label: "SCV", value: "5 mm/s" },
      { label: "Max smoothing", value: "0.12 mm" },
      { label: "Sweep", value: "5 to 135 Hz at 1 Hz/s" },
      { label: "Accel per Hz", value: "60 mm/s²" },
      { label: "Mode", value: "Pulse" },
      { label: "Analysed up to", value: "200 Hz" },
    ],
    motors: MOTORS,
    picks: [
      {
        axis: "X",
        context: "X · Performance · adxl345",
        pick: "ZV at 50.0 Hz",
        details: "vibrations 2.8% · smoothing 0.067 mm · max accel 9700 mm/s² · ζ 0.078",
      },
      {
        axis: "Y",
        context: "Y · Performance · adxl345",
        pick: "EI at 46.8 Hz",
        details: "vibrations 1.6% · smoothing 0.150 mm · max accel 4000 mm/s² · ζ 0.099",
      },
    ],
    axes: [axisOf("X"), axisOf("Y")],
    footer: { left: "Wobblescope 0.4.5", right: "Exported 2026-12-06 12:30" },
    explored: false,
    ...over,
  };
}

function psdOf(axis: string, size: { width: number; height: number }): string {
  return (
    `<svg width="${size.width}" height="${size.height}" xmlns="http://www.w3.org/2000/svg"` +
    ` viewBox="0 0 ${size.width} ${size.height}"><path d="M0 0L10 10" id="psd-${axis}"></path></svg>`
  );
}

const PIXEL = "data:image/png;base64,iVBORw0KGgo=";

function chartsFor(data: ReportData, spectrogram?: ColumnCharts["spectrogram"]): ColumnCharts[] {
  const slots = chartSlots(data, measure);
  return data.axes.map((axis) => ({
    psd: psdOf(axis.axis, slots.psd),
    spectrogram: spectrogram === undefined ? { href: PIXEL } : spectrogram,
  }));
}

function render(data: ReportData, spectrogram?: ColumnCharts["spectrogram"]): string {
  return layoutReport(data, chartsFor(data, spectrogram), measure, theme);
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

/** The nested `<svg>` elements the frequency profiles are placed in. */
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

interface Box {
  text: string;
  x: number;
  y: number;
  right: number;
  size: number;
}

/**
 * The header's texts, split by whether they sit left or right of the motors table's own left edge.
 * A narrow motors column can wrap its "Stepper" head mid-word, so the edge is the least x of any
 * fragment of it rather than the whole word.
 */
function headerBoxes(svg: string, stripTop: number): { motors: Box[]; left: Box[] } {
  const fragments = own(svg, "text").filter((el) => {
    const text = el.textContent ?? "";
    return text.length > 0 && "Stepper".startsWith(text);
  });
  const threshold = Math.min(...fragments.map((el) => Number(el.getAttribute("x"))));
  const boxes = own(svg, "text")
    .map((el) => {
      const text = el.textContent ?? "";
      const x = Number(el.getAttribute("x"));
      return {
        text,
        x,
        y: Number(el.getAttribute("y")),
        right: x + measure(text, styleOf(el)),
        size: styleOf(el).size,
      };
    })
    .filter((box) => box.y < stripTop);
  return { motors: boxes.filter((box) => box.x >= threshold), left: boxes.filter((box) => box.x < threshold) };
}

function textAt(svg: string, text: string): { x: number; y: number; el: Element } {
  const el = own(svg, "text").find((candidate) => candidate.textContent === text);
  if (!el) throw new Error(`no text ${text}`);
  return { x: Number(el.getAttribute("x")), y: Number(el.getAttribute("y")), el };
}

describe("chartSlots", () => {
  it("splits each column's chart height 60 % profile and 40 % spectrogram", () => {
    const slots = chartSlots(dataOf(), measure);
    const total = slots.psd.height + slots.spectrogram.height;

    expect(total).toBeGreaterThan(0);
    expect(slots.psd.height).toBeCloseTo(total * 0.6, 0);
    expect(slots.spectrogram.height).toBeCloseTo(total * 0.4, 0);
  });

  it("gives two axes half the content width each and one axis all of it", () => {
    const two = chartSlots(dataOf(), measure);
    const one = chartSlots(dataOf({ axes: [axisOf("X")], picks: [dataOf().picks[0]] }), measure);

    expect(two.psd.width).toBeLessThan(CONTENT_WIDTH / 2);
    expect(two.spectrogram.width).toBe(two.psd.width);
    expect(one.psd.width).toBe(CONTENT_WIDTH);
  });

  it("gives the charts the size they are drawn in the page at", () => {
    const data = dataOf();
    const slots = chartSlots(data, measure);
    const svg = render(data);

    const nested = nestedCharts(svg);
    expect(nested).toHaveLength(2);
    for (const chart of nested) {
      expect(Number(chart.getAttribute("width"))).toBeCloseTo(slots.psd.width, 2);
      expect(Number(chart.getAttribute("height"))).toBeCloseTo(slots.psd.height, 2);
    }
    for (const image of own(svg, "image")) {
      expect(Number(image.getAttribute("width"))).toBeCloseTo(slots.spectrogram.width, 2);
      expect(Number(image.getAttribute("height"))).toBeCloseTo(slots.spectrogram.height, 2);
    }
  });
});

describe("layoutReport", () => {
  it("writes one well formed A3 landscape page with escaped text", () => {
    const data = dataOf({ title: 'Voron <&>" test' });
    const svg = render(data);
    const root = parse(svg).documentElement;

    expect(root.getAttribute("width")).toBe(String(PAGE.width));
    expect(root.getAttribute("height")).toBe(String(PAGE.height));
    expect(root.getAttribute("viewBox")).toBe(`0 0 ${PAGE.width} ${PAGE.height}`);
    expect(readingOrder(svg)).toContain('Voron <&>" test');
  });

  it("keeps every text inside the page margins", () => {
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
    }
  });

  it("reads from the title down to the footer", () => {
    const data = dataOf();
    const order = readingOrder(render(data));
    const at = (text: string) => {
      const index = order.indexOf(text);
      expect(index, `no text ${text}`).toBeGreaterThanOrEqual(0);
      return index;
    };

    const sequence = [
      data.title,
      data.subtitle,
      "SCV",
      "X · Performance · adxl345",
      "ZV at 50.0 Hz",
      data.axes[0].heading,
      "zv-X",
      data.footer.left,
    ];
    const places = sequence.map(at);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(new Set(places).size).toBe(places.length);
    expect(order[order.length - 1]).toBe(data.footer.right);
  });

  it("writes every settings field, pick and axis heading", () => {
    const data = dataOf();
    const order = readingOrder(render(data));

    for (const field of data.settings) {
      if (field === null) continue;
      expect(order).toContain(field.label);
      expect(order).toContain(field.value);
    }
    for (const pick of data.picks) {
      expect(order).toContain(pick.context);
      expect(order).toContain(String(pick.pick));
      expect(order).toContain(pick.details);
    }
    for (const axis of data.axes) {
      expect(order).toContain(axis.heading);
      for (const row of axis.rows) expect(order).toContain(row.name);
    }
    expect(order).toContain(data.footer.left);
    expect(order).toContain(data.footer.right);
  });

  it("puts the motors table in the header and notes a missing autotune under it", () => {
    const svg = render(dataOf());

    const stepper = textAt(svg, "Stepper");
    const note = textAt(svg, "TMC Autotune not detected");
    expect(stepper.x).toBeGreaterThan(PAGE.width / 2);
    expect(note.y).toBeGreaterThan(textAt(svg, "stepper_y").y);
    expect(note.y).toBeLessThan(textAt(svg, "X · Performance · adxl345").y);
  });

  it("keeps a motors table with a long motor name clear of the settings", () => {
    const motor = "ldo-42sth48-2504ac prototype with an unreasonably long name";
    const data = dataOf({
      motors: {
        columns: [
          { key: "stepper", label: "Stepper" },
          { key: "driver", label: "Driver" },
          { key: "motor", label: "Motor" },
          { key: "run_current", label: "Run" },
          { key: "microsteps", label: "µsteps" },
          { key: "tuning_goal", label: "Autotune" },
          { key: "voltage", label: "V" },
        ],
        rows: [
          ["stepper_x", "tmc5160", motor, "1.40 A", "32", "performance", "24"],
          ["stepper_y", "tmc5160", motor, "1.40 A", "32", "performance", "24"],
        ],
        autotune: true,
      },
    });
    const svg = render(data);
    const { motors, left } = headerBoxes(svg, textAt(svg, data.picks[0].context).y);

    expect(motor.length).toBeGreaterThanOrEqual(58);
    expect(motors.length).toBeGreaterThan(0);
    expect(Math.max(...left.map((box) => box.right))).toBeLessThanOrEqual(Math.min(...motors.map((box) => box.x)));
    expect(Math.max(...motors.map((box) => box.right))).toBeLessThanOrEqual(RIGHT + 0.01);
  });

  it("wraps a settings value too wide for its column", () => {
    const value = "5 to 135 Hz at 1 Hz/s, repeated twice per axis with a long trailing remark";
    const data = dataOf({ settings: [...dataOf().settings.slice(0, 2), { label: "Sweep", value }] });
    const svg = render(data);
    const order = readingOrder(svg);
    const { motors, left } = headerBoxes(svg, textAt(svg, data.picks[0].context).y);

    expect(order).not.toContain(value);
    const parts = order.filter((text) => value.includes(text) && text !== "");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(" ")).toBe(value);
    expect(Math.max(...left.map((box) => box.right))).toBeLessThanOrEqual(Math.min(...motors.map((box) => box.x)));
  });

  it("wraps a long Combined pick's context onto further lines without overlapping its pick", () => {
    const contributors = "chip-alpha-with-a-rather-long-name, chip-beta-with-a-rather-long-name";
    expect(contributors.length).toBeGreaterThanOrEqual(60);
    const context = `X · Performance · Combined (${contributors})`;
    const data = dataOf({ picks: [{ ...dataOf().picks[0], context }, dataOf().picks[1]] });
    const svg = render(data);
    const order = readingOrder(svg);

    const parts = order.filter((text) => context.includes(text) && text !== "");
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(" ")).toBe(context);

    const contextYs = own(svg, "text")
      .filter((el) => parts.includes(el.textContent ?? ""))
      .map((el) => Number(el.getAttribute("y")));
    expect(new Set(contextYs).size).toBe(parts.length);
    expect(Math.max(...contextYs)).toBeLessThan(textAt(svg, "ZV at 50.0 Hz").y);
  });

  it("draws Analysed under Sweep whether the session is a pulse or a sweep test", () => {
    const pulse = dataOf();
    const sweep = dataOf({
      settings: [
        ...dataOf().settings.slice(0, 4),
        { label: "Mode", value: "Sweeping, 400 mm/s², 1.2 s" },
        dataOf().settings[5],
      ],
    });
    for (const data of [pulse, sweep]) {
      const svg = render(data);
      expect(textAt(svg, "Analysed up to").x).toBe(textAt(svg, "Sweep").x);
    }
  });

  it("draws Mode under Max smoothing", () => {
    const svg = render(dataOf());
    expect(textAt(svg, "Mode").x).toBe(textAt(svg, "Max smoothing").x);
  });

  it("draws no text for a null settings cell but keeps the following cell's column", () => {
    const data = dataOf({
      settings: [
        dataOf().settings[0],
        dataOf().settings[1],
        dataOf().settings[2],
        null,
        dataOf().settings[4],
        dataOf().settings[5],
      ],
    });
    const svg = render(data);
    const order = readingOrder(svg);

    expect(order).not.toContain("Accel per Hz");
    expect(textAt(svg, "Mode").x).toBe(textAt(svg, "Max smoothing").x);
  });

  it("leaves the motors block out without recorded motors", () => {
    const order = readingOrder(render(dataOf({ motors: null })));

    expect(order).not.toContain("Stepper");
    expect(order).not.toContain("TMC Autotune not detected");
  });

  it("marks the picked row with a bold line and a check in the success colour", () => {
    const data = dataOf({ axes: [axisOf("X")], picks: [dataOf().picks[0]] });
    const svg = render(data);

    expect(styleOf(textAt(svg, "ei-X").el).weight).toBe("bold");
    expect(styleOf(textAt(svg, "zv-X").el).weight).toBe("normal");
    const marks = own(svg, "path").filter((el) => el.getAttribute("stroke") === theme.success);
    expect(marks).toHaveLength(1);
    const row = textAt(svg, "ei-X");
    const points = (marks[0].getAttribute("d") ?? "").match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    expect(points.length).toBeGreaterThanOrEqual(4);
    for (const [index, value] of points.entries()) {
      if (index % 2 === 0) expect(value).toBeLessThan(row.x);
      else expect(Math.abs(value - row.y)).toBeLessThan(16);
    }
  });

  it("leaves a table without a pick unmarked", () => {
    const data = dataOf({
      axes: [axisOf("X", { rows: [rowOf({ name: "zv-X" })], pickedShaper: null })],
      picks: [dataOf().picks[0]],
    });
    const svg = render(data);

    expect(own(svg, "path").filter((el) => el.getAttribute("stroke") === theme.success)).toHaveLength(0);
  });

  it("puts an axis without a recommendation's note where its table would be", () => {
    const note = "No shaper could be fitted for this axis";
    const data = dataOf({ axes: [axisOf("X", { rows: [], note })], picks: [dataOf().picks[0]] });
    const svg = render(data);

    expect(readingOrder(svg)).toContain(note);
    expect(readingOrder(svg)).not.toContain("Shaper");
  });

  it("puts the second axis in the right half of the page", () => {
    const data = dataOf();
    const svg = render(data);

    expect(textAt(svg, data.axes[0].heading).x).toBeLessThan(PAGE.width / 2);
    expect(textAt(svg, data.axes[1].heading).x).toBeGreaterThan(PAGE.width / 2);
  });

  it("writes a failed spectrogram's text in its slot", () => {
    const error = "The spectrogram could not be computed";
    const svg = render(dataOf(), { error });

    expect(own(svg, "image")).toHaveLength(0);
    expect(readingOrder(svg).filter((text) => text === error)).toHaveLength(2);
  });

  it("marks an explored selection next to the title", () => {
    const data = dataOf({ explored: true });
    const svg = render(data);

    const explored = textAt(svg, "explored, not saved");
    const title = textAt(svg, data.title);
    expect(explored.y).toBe(title.y);
    expect(explored.x).toBeGreaterThan(title.x);
    expect(explored.el.getAttribute("fill")).toBe(theme.muted);
    expect(styleOf(explored.el).size).toBe(12);
    expect(readingOrder(render(dataOf()))).not.toContain("explored, not saved");
  });

  it("always draws the subtitle under the title, and moves a long title's explored note below it too", () => {
    const shortTitle = dataOf({ explored: true });
    const shortSvg = render(shortTitle);
    const shortTitleBox = textAt(shortSvg, shortTitle.title);
    expect(textAt(shortSvg, shortTitle.subtitle).y).toBeGreaterThan(shortTitleBox.y);

    const longTitle = "A".repeat(170);
    const data = dataOf({ title: longTitle, explored: true });
    const svg = render(data);
    const titleLines = own(svg, "text").filter((el) => longTitle.includes(el.textContent ?? ""));
    const lastTitleY = Math.max(...titleLines.map((el) => Number(el.getAttribute("y"))));

    expect(titleLines.length).toBeGreaterThan(1);
    const explored = textAt(svg, "explored, not saved");
    expect(explored.y).toBeGreaterThan(lastTitleY);
    expect(textAt(svg, data.subtitle).y).toBeGreaterThan(explored.y);
  });

  it("sets nothing below ten points", () => {
    const svg = render(dataOf({ explored: true }));

    for (const el of own(svg, "text")) expect(styleOf(el).size).toBeGreaterThanOrEqual(10);
  });
});
