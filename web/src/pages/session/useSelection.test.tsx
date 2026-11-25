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

const ready = (): AxisInput => ({ state: "ready", analysis: analysis() });

describe("useSelection", () => {
  it("waits until no axis is pending", async () => {
    const select = vi.fn(fakeSelect);
    const client = clientWith(select);
    const x = ready();
    const { result, rerender } = renderHook(
      ({ y }: { y: AxisInput }) => useSelection({ profile: "balanced", choice: "combined", x, y, client }),
      { initialProps: { y: { state: "pending" } as AxisInput } },
    );
    expect(select).not.toHaveBeenCalled();
    expect(result.current).toEqual({ selection: null, pending: true });
    rerender({ y: ready() });
    await waitFor(() => expect(result.current.pending).toBe(false));
    expect(select).toHaveBeenCalledTimes(1);
    expect(result.current.selection?.axes.map((a) => a.axis)).toEqual(["X", "Y"]);
  });

  it("keeps the previous selection while recomputing", async () => {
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
    expect(result.current.selection?.profile).toBe("balanced");
    expect(result.current.pending).toBe(false);
    const next = await fakeSelect({ profile: "performance", choice: "combined", x: null, y: null });
    act(() => release(next));
    await waitFor(() => expect(result.current.selection?.profile).toBe("performance"));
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
});
