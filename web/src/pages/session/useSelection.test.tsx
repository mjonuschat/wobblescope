import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AnalysisClient } from "@/analysis/client";
import type { Selection } from "@/lib/generated/Selection";
import { analysis } from "@/test/fixtures";
import { fakeSelect } from "@/test/selection";

import { type AxisInput, useSelection } from "./useSelection";

function clientWith(select: AnalysisClient["select"]) {
  return { select } as AnalysisClient;
}

const stubSelection = (profile: Selection["profile"]): Selection => ({
  profile,
  choice: "combined",
  best_y: null,
  axes: [],
});

const ready = (): AxisInput => ({ state: "ready", analysis: analysis() });

describe("useSelection", () => {
  it("waits until no axis is pending", async () => {
    const select = vi.fn(fakeSelect);
    const client = clientWith(select);
    const x = ready();
    const { result, rerender } = renderHook(
      ({ y }: { y: AxisInput }) => useSelection({ profile: "balanced", choice: "best_y", x, y, client }),
      { initialProps: { y: { state: "pending" } as AxisInput } },
    );
    expect(select).not.toHaveBeenCalled();
    expect(result.current).toEqual({ selection: null, pending: true, error: false, pendingAxes: ["Y"] });
    rerender({ y: ready() });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(select).toHaveBeenCalledTimes(1);
    expect(result.current.selection?.axes.map((a) => a.axis)).toEqual(["X", "Y"]);
  });

  it("does not present the previous selection while the next one is computed", async () => {
    let release: (selection: Selection) => void = () => {};
    const select = vi
      .fn<AnalysisClient["select"]>()
      .mockImplementationOnce(fakeSelect)
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const client = clientWith(select);
    const x = ready();
    const y = ready();
    const { result, rerender } = renderHook(
      ({ profile }: { profile: "balanced" | "performance" }) =>
        useSelection({ profile, choice: "combined", x, y, client }),
      { initialProps: { profile: "balanced" } },
    );
    await waitFor(() => expect(result.current.selection?.profile).toBe("balanced"));
    rerender({ profile: "performance" });
    await waitFor(() => expect(select).toHaveBeenCalledTimes(2));
    expect(result.current).toEqual({ selection: null, pending: true, error: false, pendingAxes: [] });
    const next = await fakeSelect({ profile: "performance", choice: "combined", x: null, y: null });
    act(() => release(next));
    await waitFor(() => expect(result.current.selection?.profile).toBe("performance"));
  });

  it("does not present a selection computed for other analyses", async () => {
    const select = vi
      .fn<AnalysisClient["select"]>()
      .mockImplementationOnce(fakeSelect)
      .mockImplementationOnce(() => new Promise(() => {}));
    const client = clientWith(select);
    const y = ready();
    const { result, rerender } = renderHook(
      ({ x }: { x: AxisInput }) => useSelection({ profile: "balanced", choice: "combined", x, y, client }),
      { initialProps: { x: ready() } },
    );
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    rerender({ x: ready() });
    expect(result.current.selection).toBeNull();
    expect(result.current.pending).toBe(true);
  });

  it("reports an error when select rejects and clears it when the inputs change", async () => {
    const select = vi
      .fn<AnalysisClient["select"]>()
      .mockRejectedValueOnce(new Error("worker failed"))
      .mockImplementationOnce(() => new Promise(() => {}));
    const client = clientWith(select);
    const x = ready();
    const y = ready();
    const { result, rerender } = renderHook(
      ({ profile }: { profile: "balanced" | "performance" }) =>
        useSelection({ profile, choice: "combined", x, y, client }),
      { initialProps: { profile: "balanced" } },
    );
    await waitFor(() => expect(result.current.error).toBe(true));
    expect(result.current.selection).toBeNull();
    expect(result.current.pending).toBe(false);
    rerender({ profile: "performance" });
    expect(result.current).toEqual({ selection: null, pending: true, error: false, pendingAxes: [] });
  });

  it("still ignores a late response for older inputs", async () => {
    const releases: Array<(selection: Selection) => void> = [];
    const select = vi.fn<AnalysisClient["select"]>(() => new Promise((resolve) => releases.push(resolve)));
    const client = clientWith(select);
    const x = ready();
    const y = ready();
    const { result, rerender } = renderHook(
      ({ profile }: { profile: "balanced" | "performance" }) =>
        useSelection({ profile, choice: "combined", x, y, client }),
      { initialProps: { profile: "balanced" } },
    );
    rerender({ profile: "performance" });
    await waitFor(() => expect(select).toHaveBeenCalledTimes(2));
    act(() => releases[1](stubSelection("performance")));
    await waitFor(() => expect(result.current.selection?.profile).toBe("performance"));
    act(() => releases[0](stubSelection("balanced")));
    expect(result.current.selection?.profile).toBe("performance");
  });

  it("passes an absent axis to select as null and still returns a selection", async () => {
    const select = vi.fn(fakeSelect);
    const x = ready();
    const { result } = renderHook(() =>
      useSelection({ profile: "rethonance", choice: "best_y", x, y: { state: "absent" }, client: clientWith(select) }),
    );
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    expect(select).toHaveBeenCalledWith({
      profile: "rethonance",
      choice: "best_y",
      x: x.state === "ready" ? x.analysis : null,
      y: null,
    });
    expect(result.current.selection?.axes[1].unavailable).toBe("no_axis");
  });

  it("calls select for a chip choice while the other axis is pending", async () => {
    const select = vi.fn(fakeSelect);
    const x = ready();
    const { result } = renderHook(() =>
      useSelection({
        profile: "balanced",
        choice: { chip: "a" },
        x,
        y: { state: "pending" },
        client: clientWith(select),
      }),
    );
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    expect(select).toHaveBeenCalledWith({
      profile: "balanced",
      choice: { chip: "a" },
      x: x.state === "ready" ? x.analysis : null,
      y: null,
    });
    expect(result.current.pendingAxes).toEqual(["Y"]);
  });

  it("waits for both axes for best y", async () => {
    const select = vi.fn(fakeSelect);
    const { result } = renderHook(() =>
      useSelection({
        profile: "rethonance",
        choice: "best_y",
        x: ready(),
        y: { state: "pending" },
        client: clientWith(select),
      }),
    );
    expect(select).not.toHaveBeenCalled();
    expect(result.current).toEqual({ selection: null, pending: true, error: false, pendingAxes: ["Y"] });
  });

  it("recomputes when the pending axis arrives", async () => {
    const select = vi.fn(fakeSelect);
    const client = clientWith(select);
    const x = ready();
    const { result, rerender } = renderHook(
      ({ y }: { y: AxisInput }) => useSelection({ profile: "balanced", choice: "combined", x, y, client }),
      { initialProps: { y: { state: "pending" } as AxisInput } },
    );
    await waitFor(() => expect(result.current.selection).not.toBeNull());
    expect(result.current.selection?.axes.find((a) => a.axis === "Y")?.unavailable).toBe("no_axis");
    rerender({ y: ready() });
    expect(result.current.selection).toBeNull();
    await waitFor(() => expect(result.current.selection?.axes.find((a) => a.axis === "Y")?.unavailable).toBeNull());
    expect(select).toHaveBeenCalledTimes(2);
    expect(result.current.pendingAxes).toEqual([]);
  });
});
