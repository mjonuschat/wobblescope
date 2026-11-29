import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_MAX_FREQUENCY,
  MAX_FREQUENCIES,
  parseMaxFrequency,
  setMaxFrequency,
  useMaxFrequency,
} from "./maxFrequency";

const KEY = "wobblescope-vibrations-max-frequency";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("the vibrations frequency range", () => {
  it("offers 200, 300, 400, 600 and 1000 Hz and opens on 1000", () => {
    expect(MAX_FREQUENCIES).toEqual([200, 300, 400, 600, 1000]);
    expect(DEFAULT_MAX_FREQUENCY).toBe(1000);
    const { result } = renderHook(() => useMaxFrequency());
    expect(result.current).toBe(1000);
  });

  it("remembers a choice in the browser", () => {
    const { result } = renderHook(() => useMaxFrequency());
    act(() => setMaxFrequency(400));
    expect(result.current).toBe(400);
    expect(window.localStorage.getItem(KEY)).toBe("400");
    expect(renderHook(() => useMaxFrequency()).result.current).toBe(400);
  });

  it("falls back to 1000 for a stored value that is not a choice", () => {
    for (const stored of ["123", "abc", "", "1e3", "400.5", "-200"]) {
      window.localStorage.setItem(KEY, stored);
      expect(renderHook(() => useMaxFrequency()).result.current).toBe(1000);
    }
    expect(parseMaxFrequency(null)).toBe(1000);
    expect(parseMaxFrequency("600")).toBe(600);
  });

  it("keeps the choice until the page closes when the browser refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useMaxFrequency());
    act(() => setMaxFrequency(600));
    expect(result.current).toBe(600);
  });
});
