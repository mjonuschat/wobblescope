import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { AnalysisResult } from "@/analysis/protocol";
import type { Selection } from "@/lib/generated/Selection";
import { analysis, candidate, recommendation, twoAxisMeta } from "@/test/fixtures";
import { fakeSelect } from "@/test/selection";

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

function pair(selection: Selection | null, x: AnalysisResult, y: AnalysisResult) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AxisPairResults
        columns={[
          { axis: "X", result: x, source: { sessionId: "s", axis: "X" } },
          { axis: "Y", result: y, source: { sessionId: "s", axis: "Y" } },
        ]}
        meta={twoAxisMeta("s")}
        overrides={[]}
        selection={selection}
        pending={false}
        readOnly
      />
    </QueryClientProvider>
  );
}

/** X recommends mzv at 48.2 Hz and Y ei at 60 Hz. */
async function mixed() {
  const x = result(100);
  const y = result(400);
  y.analysis.worst_case = recommendation(candidate("ei", 60));
  const selection = await fakeSelect({ profile: "balanced", choice: "combined", x: x.analysis, y: y.analysis });
  return { x, y, selection };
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
          selection={null}
          pending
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

  it("shows one recommendation per axis", async () => {
    const { x, y, selection } = await mixed();
    render(pair(selection, x, y));
    const cards = screen.getAllByRole("region", { name: "Recommended input shaper" });
    expect(cards.map((c) => within(c).getByText(/ at \d/).textContent)).toEqual(["mzv at 48.2 Hz", "ei at 60.0 Hz"]);
  });

  it("config for both axes uses the selection snippets", async () => {
    const { x, y, selection } = await mixed();
    render(pair(selection, x, y));
    const both = screen.getByRole("region", { name: "Config for both axes" });
    expect(both.querySelector("pre")?.textContent).toBe(
      "[input_shaper]\nshaper_type_x: mzv\nshaper_freq_x: 48.2\ndamping_ratio_x: 0.1\nshaper_type_y: ei\nshaper_freq_y: 60.0\ndamping_ratio_y: 0.1\n",
    );
  });

  it("chip tabs do not change the recommendation", async () => {
    const { x, y, selection } = await mixed();
    render(pair(selection, x, y));
    for (const name of ["B", "All chips"]) {
      const tab = screen.getByRole("tab", { name });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
    }
    const cards = screen.getAllByRole("region", { name: "Recommended input shaper" });
    expect(cards.map((c) => within(c).getByText(/ at \d/).textContent)).toEqual(["mzv at 48.2 Hz", "ei at 60.0 Hz"]);
  });

  it("shows no recommendation and no config while the selection is pending", async () => {
    const { x, y } = await mixed();
    render(pair(null, x, y));
    expect(screen.queryByRole("region", { name: "Config for both axes" })).toBeNull();
    expect(screen.queryByText(/ at \d+\.\d Hz/)).toBeNull();
  });
});
