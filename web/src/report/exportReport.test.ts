import { describe, expect, it } from "vitest";

import { assertSpectrogramScale } from "./exportReport";

describe("assertSpectrogramScale", () => {
  it("rejects a capture ratio that does not exceed the renderer's own", () => {
    expect(() => assertSpectrogramScale(1, 1)).toThrow(/spectrogram/);
    expect(() => assertSpectrogramScale(1, 2)).toThrow(/spectrogram/);
  });

  it("accepts a capture ratio above the renderer's own", () => {
    expect(() => assertSpectrogramScale(2, 1)).not.toThrow();
  });
});
