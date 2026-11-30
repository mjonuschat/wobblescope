import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AnalysisResult } from "@/analysis/protocol";
import { analysis, twoAxisMeta } from "@/test/fixtures";

import { AxisPairResults } from "./AxisPairResults";

const options = vi.hoisted(() => [] as { yAxis?: { max?: number } }[]);
const psdMaxes = vi.hoisted(() => [] as number[]);
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ option, label }: { option: { yAxis?: { max?: number } | { max?: number }[] }; label: string }) => {
    if (label.startsWith("All chips")) options.push(option as { yAxis?: { max?: number } });
    if (label.startsWith("PSD of")) {
      const y = option.yAxis;
      const max = Array.isArray(y) ? y[0]?.max : y?.max;
      if (typeof max === "number") psdMaxes.push(max);
    }
    return null;
  },
}));

function result(peak: number): AnalysisResult {
  const a = analysis();
  if (a.summed) a.summed = { ...a.summed, psd: [1, peak, 1] };
  return { analysis: a, snippets: { perChip: [null, null] } };
}

function scaled(factor: number): AnalysisResult {
  const a = analysis();
  a.per_chip = a.per_chip.map((chip) => ({
    ...chip,
    datasets: chip.datasets.map(
      ([point, data]) => [point, { ...data, psd_sum: data.psd_sum.map((v) => v * factor) }] as [number, typeof data],
    ),
  }));
  return { analysis: a, snippets: { perChip: [null, null] } };
}

function pair(recommendedChips: string[], x: AnalysisResult, y: AnalysisResult) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AxisPairResults
        columns={[
          { axis: "X", result: x, source: { sessionId: "s", axis: "X" } },
          { axis: "Y", result: y, source: { sessionId: "s", axis: "Y" } },
        ]}
        meta={twoAxisMeta("s")}
        overrides={[]}
        recommendedChips={recommendedChips}
        readOnly
      />
    </QueryClientProvider>
  );
}

describe("AxisPairResults", () => {
  it("gives each axis chart its own vibration scale", () => {
    psdMaxes.length = 0;
    render(pair([], scaled(1), scaled(3)));
    expect(Math.min(...psdMaxes)).toBeCloseTo(5.25, 10);
    expect(Math.max(...psdMaxes)).toBeCloseTo(15.75, 10);
  });

  it("gives each all-chips chart its own vibration scale", () => {
    options.length = 0;
    render(
      <QueryClientProvider client={new QueryClient()}>
        <AxisPairResults
          columns={[
            { axis: "X", result: result(100), source: { sessionId: "s", axis: "X" } },
            { axis: "Y", result: result(400), source: { sessionId: "s", axis: "Y" } },
          ]}
          meta={twoAxisMeta("s")}
          overrides={[]}
          recommendedChips={[]}
          readOnly
        />
      </QueryClientProvider>,
    );
    const tab = screen.getByRole("tab", { name: "All chips" });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    const maxes = options.slice(-2).map((o) => o.yAxis?.max);
    expect(maxes).toEqual([105, 420]);
  });

  it("holds no recommendation, which the panel above owns", () => {
    render(pair([], result(100), result(400)));
    expect(screen.queryByRole("region", { name: "Recommended input shaper" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Config for both axes" })).toBeNull();
    expect(screen.queryByText(/ at \d+\.\d Hz/)).toBeNull();
  });

  it("marks the chip tabs that supply the recommendation", () => {
    render(pair(["b"], result(100), result(400)));
    const marked = screen.getByRole("tab", { name: /^Supplies the recommendation\s*B$/ });
    expect(marked.querySelector('[aria-hidden="true"]')?.className).toContain("bg-primary");
    expect(screen.getByRole("tab", { name: "A" })).toBeTruthy();
  });

  it("the chip tabs still do not change the recommendation", () => {
    render(pair(["a"], result(100), result(400)));
    for (const name of ["B", "All chips"]) {
      const tab = screen.getByRole("tab", { name });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    }
    expect(screen.getByRole("tab", { name: /^Supplies the recommendation\s*A$/ })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: /^Supplies the recommendation\s*B$/ })).toBeNull();
  });
});
