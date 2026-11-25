import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { setDefaultProfile, useSessionSelection } from "./selectionStore";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  act(() => setDefaultProfile("balanced"));
  window.localStorage.clear();
});

describe("the session selection", () => {
  it("a new session starts on the default profile and its default chip", () => {
    act(() => setDefaultProfile("rethonance"));
    const { result } = renderHook(() => useSessionSelection("new"));
    expect(result.current.profile).toBe("rethonance");
    expect(result.current.choice).toBe("best_y");
  });

  it("changing the default leaves a stored session choice alone", () => {
    const { result } = renderHook(() => useSessionSelection("kept"));
    act(() => result.current.setProfile("performance"));
    act(() => setDefaultProfile("rethonance"));
    expect(result.current.profile).toBe("performance");
    expect(result.current.choice).toBe("combined");
    expect(JSON.parse(window.localStorage.getItem("wobblescope-selection:kept") ?? "")).toEqual({
      profile: "performance",
      choice: "combined",
    });
  });

  it("switching profile resets the chip to the profile default", () => {
    const { result } = renderHook(() => useSessionSelection("switch"));
    act(() => result.current.setChoice({ chip: "adxl" }));
    act(() => result.current.setProfile("rethonance"));
    expect(result.current.choice).toBe("best_y");
  });

  it("overriding the chip keeps the profile", () => {
    const { result } = renderHook(() => useSessionSelection("override"));
    act(() => result.current.setProfile("performance"));
    act(() => result.current.setChoice({ chip: "adxl" }));
    expect(result.current.profile).toBe("performance");
    expect(result.current.choice).toEqual({ chip: "adxl" });
  });

  it("each later switch resets the chip again", () => {
    const { result } = renderHook(() => useSessionSelection("again"));
    act(() => result.current.setProfile("performance"));
    act(() => result.current.setChoice({ chip: "adxl" }));
    act(() => result.current.setProfile("balanced"));
    expect(result.current.choice).toBe("combined");
    act(() => result.current.setChoice("best_y"));
    act(() => result.current.setProfile("performance"));
    expect(result.current.choice).toBe("combined");
  });

  it("a stored choice survives a remount", () => {
    const first = renderHook(() => useSessionSelection("remount"));
    act(() => first.result.current.setProfile("rethonance"));
    act(() => first.result.current.setChoice({ chip: "lis2dw" }));
    first.unmount();
    const second = renderHook(() => useSessionSelection("remount"));
    expect(second.result.current.profile).toBe("rethonance");
    expect(second.result.current.choice).toEqual({ chip: "lis2dw" });
  });

  it("a stored chip that is not offered is kept, not replaced", () => {
    window.localStorage.setItem(
      "wobblescope-selection:ghost",
      JSON.stringify({ profile: "balanced", choice: { chip: "gone" } }),
    );
    const { result } = renderHook(() => useSessionSelection("ghost"));
    expect(result.current.choice).toEqual({ chip: "gone" });
  });

  it("corrupt stored JSON falls back to the default", () => {
    act(() => setDefaultProfile("performance"));
    for (const [id, raw] of [
      ["junk", "{not json"],
      ["shape", JSON.stringify({ profile: "nope", choice: "combined" })],
      ["choice", JSON.stringify({ profile: "balanced", choice: 3 })],
    ]) {
      window.localStorage.setItem(`wobblescope-selection:${id}`, raw);
      const { result } = renderHook(() => useSessionSelection(id));
      expect(result.current.profile).toBe("performance");
      expect(result.current.choice).toBe("combined");
    }
  });

  it("refused storage keeps the choice for the page", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const { result } = renderHook(() => useSessionSelection("private"));
    act(() => result.current.setProfile("rethonance"));
    act(() => result.current.setChoice({ chip: "adxl" }));
    expect(result.current.profile).toBe("rethonance");
    expect(result.current.choice).toEqual({ chip: "adxl" });
  });

  it("returns the same object until something changes", () => {
    const { result, rerender } = renderHook(() => useSessionSelection("stable"));
    const before = result.current;
    rerender();
    expect(result.current).toBe(before);
  });
});
