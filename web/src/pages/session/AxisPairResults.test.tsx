import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AnalysisResult } from "@/analysis/protocol";
import { analysis, twoAxisMeta } from "@/test/fixtures";

import { AxisPairResults } from "./AxisPairResults";

const options = vi.hoisted(() => [] as { yAxis?: { max?: number } }[]);
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ option, label }: { option: { yAxis?: { max?: number } }; label: string }) => {
    if (label.startsWith("All chips")) options.push(option);
    return null;
  },
}));

function result(peak: number): AnalysisResult {
  const a = analysis();
  if (a.summed) a.summed = { ...a.summed, psd: [1, peak, 1] };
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
  it("gives the two all-chips charts one vibration scale, the larger of the two", () => {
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
    expect(maxes).toEqual([420, 420]);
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
