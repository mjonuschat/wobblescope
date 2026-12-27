import { describe, expect, it } from "vitest";

import { pairLetter } from "@/components/charts/beltOptions";
import { AB_BELTS } from "@/pages/session/belts/beltNames";
import { beltsResult } from "@/test/fixtures";

import type { BeltsReportData } from "./beltsData";
import { BLOCK_GAP, FOOTER_LINE, PAGE, TABLE_CELL_PADDING, TABLE_ROW_LINE } from "./layout";
import { lightChartTheme } from "./lightTheme";
import { labelBoxesOverlap, type LabelBox } from "./printChart";
import { baselineOf } from "./svgText";
import type { MotorTable } from "./reportData";
import type { Measure, TextStyle } from "./svgText";
import { beltsSlots, layoutBeltsReport, type BeltsCharts } from "./beltsLayout";
import { crossSlotHeight } from "./printBelts";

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

function dataOf(over: Partial<BeltsReportData> = {}): BeltsReportData {
  return {
    title: "test-20261121T033304Z",
    stem: "test-20261121T033304Z",
    subtitle: "Belts comparison · 2026-11-20 19:33 · buster · Klipper v0.13.0-827",
    settings: [
      { label: "Sweep", value: "5 to 135 Hz at 1 Hz/s" },
      { label: "Accel per Hz", value: "60 mm/s²" },
      { label: "Mode", value: "Sweeping, 400 mm/s², 1.2 s" },
      { label: "Chip", value: "lis2dw ebb36" },
      { label: "Analysed up to", value: "200 Hz" },
      null,
    ],
    motors: MOTORS,
    similarity: "96.2%",
    beltLevel: "Belt A has a median of 1.2x belt B's power from 35 to 65 Hz",
    health: "Good (experimental)",
    offsets: [
      { letter: "α", frequencyDelta: "0.3 Hz", amplitudeDelta: "4.1 %" },
      { letter: "β", frequencyDelta: "1.1 Hz", amplitudeDelta: "6.5 %" },
    ],
    result: beltsResult(),
    chip: "lis2dw ebb36",
    names: AB_BELTS,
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

function chartsFor(data: BeltsReportData, over: Partial<BeltsCharts> = {}): BeltsCharts {
  const slots = beltsSlots(data, measure);
  return { profile: svgOf(slots.profile), cross: svgOf(slots.cross), ...over };
}

function render(data: BeltsReportData, charts?: BeltsCharts): string {
  return layoutBeltsReport(data, charts ?? chartsFor(data), measure, theme);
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

function boxesOf(svg: string): { text: string; x: number; y: number; right: number; size: number }[] {
  return own(svg, "text").map((el) => {
    const text = el.textContent ?? "";
    const x = Number(el.getAttribute("x"));
    return {
      text,
      x,
      y: Number(el.getAttribute("y")),
      right: x + measure(text, styleOf(el)),
      size: styleOf(el).size,
    };
  });
}

describe("beltsSlots", () => {
  it("sizes the two charts from the same geometry the page draws", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);
    const svg = render(data);

    const nested = nestedCharts(svg);
    expect(nested).toHaveLength(2);
    for (const slot of [slots.profile, slots.cross]) {
      const found = nested.find(
        (el) =>
          Math.abs(Number(el.getAttribute("width")) - slot.width) < 0.01 &&
          Math.abs(Number(el.getAttribute("height")) - slot.height) < 0.01,
      );
      expect(found, `no nested chart at ${slot.width} x ${slot.height}`).toBeDefined();
    }
  });

  it("gives the charts widths in a 5 : 3 ratio, with a fixed gap between them", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);

    expect(slots.profile.width / slots.cross.width).toBeCloseTo(5 / 3, 1);

    // Both widths plus the one gap between them account for the whole content width, in 5 : 3,
    // with a fixed 20 pt gap: a wrong CHART_COLUMN_GAP would otherwise still pass the ratio check.
    const contentWidth = RIGHT - LEFT;
    expect(slots.profile.width + slots.cross.width + 20).toBeCloseTo(contentWidth, 5);
    const expectedProfile = ((contentWidth - 20) * 5) / 8;
    const expectedCross = ((contentWidth - 20) * 3) / 8;
    expect(Math.abs(slots.profile.width - expectedProfile)).toBeLessThanOrEqual(1);
    expect(Math.abs(slots.cross.width - expectedCross)).toBeLessThanOrEqual(1);
  });

  it("gives the two chart slots different heights, since the table and the explanation differ", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);

    expect(slots.profile.height).not.toBeCloseTo(slots.cross.height, 0);
  });
});

describe("layoutBeltsReport", () => {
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
    expect(at(data.subtitle)).toBeLessThan(at("Sweep"));
    // The motors table sits in the header's top right corner, so it reads alongside the title and
    // settings rather than strictly after them; only its place relative to the strip is fixed.
    expect(at("Stepper")).toBeLessThan(at("Estimated similarity"));
    // The three strip labels sit on one row, so they read before any of their taller values.
    expect(at("Estimated similarity")).toBeLessThan(at("Belt level"));
    expect(at("Belt level")).toBeLessThan(at("Mechanical health"));
    expect(at("Mechanical health")).toBeLessThan(at(data.similarity));
    expect(at(data.similarity)).toBeLessThan(at("Belts frequency profiles"));
    expect(at("Belts frequency profiles")).toBeLessThan(at("Cross-belts comparison"));
    expect(at("Cross-belts comparison")).toBeLessThan(at("Frequency delta"));
    expect(at("Frequency delta")).toBeLessThan(at(data.footer.left));
    expect(order[order.length - 1]).toBe(data.footer.right);
  });

  it("leaves the motors block out without recorded motors", () => {
    const order = readingOrder(render(dataOf({ motors: null })));

    expect(order).not.toContain("Stepper");
  });

  it("aligns the Chip value with the settings grid's first column", () => {
    const svg = render(dataOf());
    const sweep = textAt(svg, "Sweep");
    const sweepValue = textAt(svg, "5 to 135 Hz at 1 Hz/s");
    const chip = textAt(svg, "Chip");
    const chipValue = textAt(svg, "lis2dw ebb36");

    expect(chip.x).toBe(sweep.x);
    expect(chipValue.x).toBe(sweepValue.x);
  });

  it("draws the offsets band's table: letters as column heads, the two row labels, and the values", () => {
    const data = dataOf();
    const svg = render(data);

    for (const offset of data.offsets) {
      textAt(svg, offset.letter);
      textAt(svg, offset.frequencyDelta);
      textAt(svg, offset.amplitudeDelta);
    }
    const letterXs = data.offsets.map((offset) => textAt(svg, offset.letter).x);
    expect(letterXs).toEqual([...letterXs].sort((a, b) => a - b));

    const freqRow = textAt(svg, "Frequency delta");
    const ampRow = textAt(svg, "Amplitude delta");
    expect(freqRow.y).toBeLessThan(ampRow.y);
    for (const offset of data.offsets) {
      expect(textAt(svg, offset.frequencyDelta).y).toBe(freqRow.y);
      expect(textAt(svg, offset.amplitudeDelta).y).toBe(ampRow.y);
      expect(textAt(svg, offset.letter).x).toBeGreaterThan(freqRow.x);
    }
  });

  it("draws the offsets table's row labels in regular weight, unlike the bold letter heads", () => {
    const data = dataOf();
    const svg = render(data);

    const corner = styleOf(textAt(svg, "Peaks").el);
    const letterHead = styleOf(textAt(svg, data.offsets[0].letter).el);
    const freqLabel = styleOf(textAt(svg, "Frequency delta").el);
    const ampLabel = styleOf(textAt(svg, "Amplitude delta").el);

    expect(corner).toEqual({ family: "sans", size: 12, weight: "bold" });
    expect(letterHead).toEqual({ family: "sans", size: 12, weight: "bold" });
    expect(freqLabel).toEqual({ family: "sans", size: 12, weight: "normal" });
    expect(ampLabel).toEqual({ family: "sans", size: 12, weight: "normal" });
  });

  it("wraps the offsets table's columns so they stay pairwise disjoint and inside the right column at 24 pairs", () => {
    const offsets = Array.from({ length: 24 }, (_, i) => ({
      letter: pairLetter(i),
      frequencyDelta: `${i + 1}.0 Hz`,
      amplitudeDelta: `${i + 1}.0 %`,
    }));
    const data = dataOf({ offsets });
    const slots = beltsSlots(data, measure);
    const crossX = LEFT + slots.profile.width + 20;
    const crossRight = crossX + slots.cross.width;
    const svg = render(data);

    const footerY = textAt(svg, data.footer.left).y;

    const tableBoxes: LabelBox[] = own(svg, "text")
      .filter((el) => {
        const x = Number(el.getAttribute("x"));
        const y = Number(el.getAttribute("y"));
        return x >= crossX - 0.01 && y < footerY;
      })
      .map((el) => {
        const text = el.textContent ?? "";
        const x = Number(el.getAttribute("x"));
        const y = Number(el.getAttribute("y"));
        const style = styleOf(el);
        return { x0: x, x1: x + measure(text, style), y0: y - style.size, y1: y };
      });

    expect(tableBoxes.length).toBeGreaterThan(24 * 2);
    for (let i = 0; i < tableBoxes.length; i += 1) {
      for (let j = i + 1; j < tableBoxes.length; j += 1) {
        expect(labelBoxesOverlap(tableBoxes[i], tableBoxes[j])).toBe(false);
      }
    }
    for (const box of tableBoxes) {
      expect(box.x0).toBeGreaterThanOrEqual(crossX - 0.01);
      expect(box.x1).toBeLessThanOrEqual(crossRight + 0.01);
      expect(box.y0).toBeLessThan(footerY);
    }
  });

  it("places the offsets table at the cross column's left edge, below the cross chart", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);
    const crossX = LEFT + slots.profile.width + 20;
    const svg = render(data);

    // The row label's own text sits one cell padding in from the table's left edge.
    const peaks = textAt(svg, "Peaks");
    expect(peaks.x).toBeCloseTo(crossX + TABLE_CELL_PADDING, 1);
  });

  it("explains the offsets with the session's belt names", () => {
    const names = { a: "X", b: "Z", aAxis: "1,0,1", bAxis: "-1,0,1" } as const;
    const text = own(render(dataOf({ names })), "text")
      .map((el) => el.textContent ?? "")
      .join(" ");
    expect(text.replace(/\s+/g, " ")).toContain("paired peaks of belt X and belt Z");
  });

  it("places the explanation at the profile column's left edge, wrapped to its width", () => {
    const svg = render(dataOf());

    // The explanation's own first wrapped line always starts with its capitalised "The"; every
    // other line starts mid-sentence, so this is a reliable anchor regardless of how it wraps.
    const explanationStart = own(svg, "text").find((el) => /^The(\s|$)/.test(el.textContent ?? ""));
    expect(explanationStart, "no explanation text found").toBeDefined();
    const explanationX = Number(explanationStart!.getAttribute("x"));
    expect(explanationX).toBeCloseTo(LEFT, 1);

    const boxes = own(svg, "text")
      .filter((el) => Math.abs(Number(el.getAttribute("x")) - explanationX) < 0.01)
      .map((el) => ({
        text: el.textContent ?? "",
        right: Number(el.getAttribute("x")) + measure(el.textContent ?? "", styleOf(el)),
      }));
    expect(boxes.length).toBeGreaterThan(1);
    for (const box of boxes) expect(box.right).toBeLessThanOrEqual(RIGHT + 0.01);
  });

  it("ends the left column's explanation at the same content bottom as the footer line, above it", () => {
    const data = dataOf();
    const svg = render(data);

    const footerY = textAt(svg, data.footer.left).y;
    const explanationStart = own(svg, "text").find((el) => /^The(\s|$)/.test(el.textContent ?? ""));
    const explanationLines = own(svg, "text").filter(
      (el) =>
        Number(el.getAttribute("x")) === Number(explanationStart!.getAttribute("x")) &&
        Number(el.getAttribute("y")) < footerY,
    );
    const explanationBottom = Math.max(...explanationLines.map((el) => Number(el.getAttribute("y"))));

    // The left column ends its block at `bottom = PAGE.height - margin.bottom - FOOTER_LINE -
    // BLOCK_GAP`; the right column's explanation checked below ends at the table under the cross
    // slot instead, which need not land on the same bottom.
    const bottom = PAGE.height - PAGE.margin.bottom - FOOTER_LINE - BLOCK_GAP;
    expect(explanationBottom).toBeLessThanOrEqual(bottom + 0.01);
    expect(bottom - explanationBottom).toBeLessThan(4); // the explanation's own baseline offset below `bottom`
    expect(explanationBottom).toBeLessThan(footerY);
  });

  it("sits the offsets table one block gap below the cross slot, not bottom-aligned to the footer", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);
    const crossX = LEFT + slots.profile.width + 20;
    const svg = render(data);

    const headingY = textAt(svg, "Cross-belts comparison").y;
    const nested = nestedCharts(svg).find(
      (el) => Math.abs(Number(el.getAttribute("width")) - slots.cross.width) < 0.01,
    );
    expect(nested, "no cross chart found").toBeDefined();
    const crossTop = Number(nested!.getAttribute("y"));
    const crossBottom = crossTop + slots.cross.height;

    const peaks = textAt(svg, "Peaks");
    // "Peaks" is the table's head row, in HEAD's 12 pt type; its baseline comes from the cell's
    // own top through the same `baselineOf` the table's rows are drawn with.
    const headSize = 12;
    const tableTop = peaks.y - (baselineOf(0, TABLE_ROW_LINE, { family: "sans", size: headSize, weight: "bold" }) - 0);

    expect(headingY).toBeLessThan(crossTop);
    expect(peaks.x).toBeCloseTo(crossX + TABLE_CELL_PADDING, 1);
    expect(Math.abs(tableTop - (crossBottom + BLOCK_GAP))).toBeLessThanOrEqual(1);

    const footerY = textAt(svg, data.footer.left).y;
    expect(crossBottom).toBeLessThan(footerY);
  });

  it("sizes the cross slot from crossSlotHeight at the column's width", () => {
    const data = dataOf();
    const slots = beltsSlots(data, measure);

    expect(slots.cross.height).toBeCloseTo(crossSlotHeight(slots.cross.width), 5);
  });

  it("says so in the right column and draws no table when there are no offsets, but still explains", () => {
    const data = dataOf({ offsets: [] });
    const slots = beltsSlots(data, measure);
    const crossX = LEFT + slots.profile.width + 20;
    const svg = render(data);
    const order = readingOrder(svg);

    expect(order).toContain("No peaks were paired across the belts.");
    expect(order).not.toContain("Frequency delta");
    const noOffsets = textAt(svg, "No peaks were paired across the belts.");
    expect(noOffsets.x).toBeCloseTo(crossX, 1);

    const explanationStart = own(svg, "text").find((el) => /^The(\s|$)/.test(el.textContent ?? ""));
    expect(explanationStart, "no explanation text found").toBeDefined();
    expect(Number(explanationStart!.getAttribute("x"))).toBeCloseTo(LEFT, 1);
  });

  it("wraps a long belt-level sentence inside its strip entry without overlapping its neighbours", () => {
    const beltLevel =
      "Belt A has a median of 1.2x belt B's power from 35 to 65 Hz across a very long and detailed span of" +
      " frequencies that keeps on going well past a single line of this width here";
    expect(beltLevel.length).toBeGreaterThanOrEqual(120);
    const data = dataOf({ beltLevel });
    const svg = render(data);
    const healthX = textAt(svg, "Mechanical health").x;
    const similarityX = textAt(svg, "Estimated similarity").x;

    const fragments = boxesOf(svg).filter(
      (box) => beltLevel.includes(box.text) && box.text !== "" && box.text !== beltLevel,
    );
    expect(fragments.length).toBeGreaterThan(1);
    expect(fragments.map((box) => box.text).join(" ")).toBe(beltLevel);
    for (const box of fragments) {
      expect(box.x).toBeGreaterThan(similarityX);
      expect(box.right).toBeLessThanOrEqual(healthX);
    }
  });

  it("draws a dash similarity without failing", () => {
    const svg = render(dataOf({ similarity: "–" }));

    expect(readingOrder(svg)).toContain("–");
  });

  it("escapes every user string", () => {
    const data = dataOf({
      title: "A & B <belt>",
      beltLevel: 'Belt A "leads" belt B\'s power',
    });
    const svg = render(data);

    expect(svg).not.toContain("A & B <belt>");
    expect(svg).toContain("A &amp; B &lt;belt&gt;");
    expect(svg).toContain("leads&quot;");
  });
});
