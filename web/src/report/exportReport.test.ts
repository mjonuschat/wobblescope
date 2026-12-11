import { describe, expect, it } from "vitest";

import { PAIR_LETTERS } from "@/components/charts/beltOptions";

import { assertSpectrogramScale, wrapGreekForPdf } from "./exportReport";
import { SVG_NS } from "./svgText";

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
