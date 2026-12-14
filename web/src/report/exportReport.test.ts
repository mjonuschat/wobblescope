import { describe, expect, it, vi } from "vitest";

import { PAIR_LETTERS } from "@/components/charts/beltOptions";
import type { AxesMapResult } from "@/lib/generated/AxesMapResult";

import type { AxesMapAxisRow, AxesMapReportData } from "./axesMapData";
import { assertSpectrogramScale, exportAxesMapReport, wrapGreekForPdf } from "./exportReport";
import { SVG_NS } from "./svgText";

const setProperties = vi.hoisted(() => vi.fn());
const save = vi.hoisted(() => vi.fn());
vi.mock("jspdf", () => ({
  jsPDF: class {
    setProperties = setProperties;
    setLanguage = vi.fn();
    save = save;
  },
}));
vi.mock("svg2pdf.js", () => ({ svg2pdf: vi.fn().mockResolvedValue(undefined) }));

function axisOf(over: Partial<AxesMapResult["axes"][number]> = {}): AxesMapResult["axes"][number] {
  return {
    state: "measured",
    chip_axis: "X",
    negative: false,
    confidence: 1,
    tilt_deg: 1.7,
    peaks: [80, 2, 1],
    peak_velocity: 80,
    peak_time_s: 0.2,
    ...over,
  };
}

function axesMapResultOf(over: Partial<AxesMapResult> = {}): AxesMapResult {
  return {
    chip: "adxl345",
    state: "complete",
    map: "x, -z, y",
    configured_map: null,
    axes: [axisOf({ chip_axis: "X" }), axisOf({ chip_axis: "Z", negative: true }), axisOf({ chip_axis: "Y" })],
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

const AXES_MAP_ROWS: AxesMapAxisRow[] = [
  { axis: "X", chipAxis: "x", state: "Measured", confidence: "100%", tilt: "1.7°" },
  { axis: "Y", chipAxis: "-z", state: "Measured", confidence: "100%", tilt: "1.7°" },
  { axis: "Z", chipAxis: "y", state: "Measured", confidence: "100%", tilt: "1.7°" },
];

function axesMapReportDataOf(over: Partial<AxesMapReportData> = {}): AxesMapReportData {
  const result = axesMapResultOf();
  return {
    title: "test-20261121T024151Z",
    stem: "test-20261121T024151Z",
    subtitle: "Axes map calibration · 2026-11-20 18:41 · buster · Klipper v0.13.0-827",
    settings: [
      { label: "Speed", value: "80 mm/s" },
      { label: "Acceleration", value: "1500 mm/s²" },
      { label: "Probe point", value: "X 135.5, Y 139, Z 20" },
      { label: "Chip", value: "adxl345" },
      { label: "Mounted on", value: "Toolhead" },
      { label: "Type", value: "adxl345" },
    ],
    detected: "x, -z, y",
    configured: { map: "x, y, z", note: "differs from the detected map" },
    quality: { word: "Good", tone: "ok" },
    rows: AXES_MAP_ROWS,
    result,
    footer: { left: "Wobblescope dev", right: "Exported 2026-11-20 18:45" },
    ...over,
  };
}

describe("assertSpectrogramScale", () => {
  it("rejects a capture ratio that does not exceed the renderer's own", () => {
    expect(() => assertSpectrogramScale(1, 1)).toThrow(/spectrogram/);
    expect(() => assertSpectrogramScale(1, 2)).toThrow(/spectrogram/);
  });

  it("accepts a capture ratio above the renderer's own", () => {
    expect(() => assertSpectrogramScale(2, 1)).not.toThrow();
  });
});

/** The ASCII letter jsPDF's built-in Symbol font draws as the Greek letter at the same position in `PAIR_LETTERS`. */
const SYMBOL_ASCII = "abgdezhqiklmnxoprstufcyw";

function textNode(content: string): Element {
  const document_ = new DOMParser().parseFromString(
    `<svg xmlns="${SVG_NS}"><text>${content}</text></svg>`,
    "image/svg+xml",
  );
  return document_.documentElement;
}

describe("wrapGreekForPdf", () => {
  it("has a Symbol-font ASCII equivalent for every letter of PAIR_LETTERS", () => {
    expect(SYMBOL_ASCII.length).toBe(PAIR_LETTERS.length);
    [...PAIR_LETTERS].forEach((letter, index) => {
      const root = textNode(letter);
      wrapGreekForPdf(root);
      const tspan = root.querySelector("tspan");
      expect(tspan?.getAttribute("font-family")).toBe("symbol");
      expect(tspan?.textContent).toBe(SYMBOL_ASCII[index]);
    });
  });

  it("splits a text node holding a prefix and a Greek letter into a Symbol-font span", () => {
    const root = textNode("A \u03b1");
    wrapGreekForPdf(root);
    const text = root.querySelector("text");
    expect(text?.childNodes.length).toBe(2);
    expect(text?.childNodes[0].textContent).toBe("A ");
    const tspan = text?.querySelector("tspan");
    expect(tspan?.getAttribute("font-family")).toBe("symbol");
    expect(tspan?.textContent).toBe("a");
  });

  it("wraps a text node holding only a Greek letter into a single Symbol-font span", () => {
    const root = textNode("\u03b1");
    wrapGreekForPdf(root);
    const text = root.querySelector("text");
    expect(text?.childNodes.length).toBe(1);
    const tspan = text?.querySelector("tspan");
    expect(tspan?.getAttribute("font-family")).toBe("symbol");
    expect(tspan?.textContent).toBe("a");
  });
});

describe("exportAxesMapReport", () => {
  it("writes the PDF with the axes map report's own subject", async () => {
    setProperties.mockClear();
    // jsdom has no canvas; `createMeasure` and ECharts' own text layout only need `measureText`.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => ({
      measureText: (text: string) => ({ width: text.length * 6 }),
    })) as never);
    await exportAxesMapReport(axesMapReportDataOf(), "pdf", new Date("2026-11-20T18:45:00Z"));
    expect(setProperties).toHaveBeenCalledWith(expect.objectContaining({ subject: "Wobblescope axes map report" }));
  });
});
