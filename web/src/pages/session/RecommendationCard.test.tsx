import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { FitSettings } from "@/lib/generated/FitSettings";
import type { Recommendation } from "@/lib/generated/Recommendation";
import { candidate, recommendation, settings } from "@/test/fixtures";

import { RecommendationCard } from "./RecommendationCard";

/** The selection that picks `rec.best` and reports `snippet`. */
function pickOf(rec: Recommendation, snippet: string | null, over: Partial<AxisSelection> = {}): AxisSelection {
  return {
    axis: "X",
    chip: null,
    pick: { name: rec.best.name, freq: rec.best.freq },
    contributors: [],
    snippet,
    unavailable: null,
    ...over,
  };
}

const unavailable = (reason: NonNullable<AxisSelection["unavailable"]>): AxisSelection => ({
  axis: "X",
  chip: null,
  pick: null,
  contributors: [],
  snippet: null,
  unavailable: reason,
});

describe("RecommendationCard", () => {
  it("shows the max acceleration to the nearest 100 like Klipper", () => {
    const rec = recommendation(candidate("mzv", 48.2, { max_accel: 4537 }));
    render(<RecommendationCard title="t" recommendation={rec} axisSelection={pickOf(rec, null)} />);
    expect(screen.getByText("4500 mm/s²")).toBeTruthy();
  });

  it("lists each chip behind a worst case and marks the one that sets it", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={recommendation()}
        axisSelection={pickOf(recommendation(), null)}
        datasetVibrations={[
          { chip: "a", point: 0, vibrs: 0.01 },
          { chip: "b", point: 0, vibrs: 0.032 },
        ]}
      />,
    );
    const items = screen.getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["a: 1.0%", "b: 3.2%"]);
    expect(items.map((i) => i.getAttribute("data-limiting"))).toEqual(["false", "true"]);
  });

  it("shows no per-chip list for a single dataset", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={recommendation()}
        axisSelection={pickOf(recommendation(), null)}
        datasetVibrations={[{ chip: "a", point: 0, vibrs: 0.032 }]}
      />,
    );
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("warns when the best shaper is at the highest frequency tried", () => {
    const rec = { ...recommendation(candidate("mzv", 149.8)), best_at_search_limit: true };
    render(<RecommendationCard title="t" recommendation={rec} axisSelection={pickOf(rec, null)} />);
    expect(screen.getByText(/highest frequency tried/)).toBeTruthy();
    expect(screen.getByText(/higher end frequency/)).toBeTruthy();
  });

  it("warns about the search limit when the profile picks another shaper", () => {
    const rec = { ...recommendation(), best_at_search_limit: true };
    const other = rec.all.find((c) => c.name !== rec.best.name || c.freq !== rec.best.freq)!;
    render(
      <RecommendationCard
        title="t"
        recommendation={rec}
        axisSelection={pickOf(rec, null, { pick: { name: other.name, freq: other.freq } })}
      />,
    );
    expect(screen.getByText(/highest frequency tried/)).toBeTruthy();
    expect(screen.getByText(/higher end frequency/)).toBeTruthy();
  });

  it("shows no warning when the best shaper is inside the range", () => {
    render(
      <RecommendationCard title="t" recommendation={recommendation()} axisSelection={pickOf(recommendation(), null)} />,
    );
    expect(screen.queryByText(/highest frequency tried/)).toBeNull();
  });

  it("explains the max acceleration in a tooltip on its label", async () => {
    render(
      <RecommendationCard title="t" recommendation={recommendation()} axisSelection={pickOf(recommendation(), null)} />,
    );
    expect(screen.queryByText(/not a limit of your printer/)).toBeNull();
    fireEvent.focus(screen.getByRole("button", { name: "About max acceleration" }));
    expect(await screen.findByText(/not a limit of your printer/)).toBeTruthy();
  });

  it("puts the damping ratio in the row with the vibrations, smoothing and acceleration", () => {
    render(
      <RecommendationCard title="t" recommendation={recommendation()} axisSelection={pickOf(recommendation(), null)} />,
    );
    const row = screen.getByText("Remaining vibrations").closest("dl");
    expect(row).toBe(screen.getByText("Damping ratio").closest("dl"));
    expect(row).toBe(screen.getByText("Max acceleration").closest("dl"));
  });

  it("puts the copy button on the config block itself", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={recommendation()}
        axisSelection={pickOf(recommendation(), "THE CONFIG")}
      />,
    );
    const block = screen.getByText("THE CONFIG").parentElement as HTMLElement;
    expect(within(block).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(1);
  });

  it("puts the per-chip figures under the remaining vibrations value, with no heading of their own", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={recommendation()}
        axisSelection={pickOf(recommendation(), null)}
        datasetVibrations={[
          { chip: "a", point: 0, vibrs: 0.01 },
          { chip: "b", point: 0, vibrs: 0.032 },
        ]}
      />,
    );
    const field = screen.getByText("Remaining vibrations").parentElement as HTMLElement;
    expect(within(field).getByRole("list")).toBeTruthy();
    expect(screen.queryByText("Remaining vibrations by chip")).toBeNull();
  });

  it("lists the chips behind a worst case on one line", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={recommendation()}
        axisSelection={pickOf(recommendation(), null)}
        datasetVibrations={[
          { chip: "a", point: 0, vibrs: 0.01 },
          { chip: "b", point: 0, vibrs: 0.032 },
        ]}
      />,
    );
    expect(screen.getByRole("list").className).toContain("flex-wrap");
  });

  it("shows the picked candidate and its config", () => {
    const rec = recommendation();
    const zv = rec.all[0];
    render(
      <RecommendationCard
        title="t"
        recommendation={rec}
        axisSelection={pickOf(rec, "PICKED CONFIG", { pick: { name: zv.name, freq: zv.freq } })}
      />,
    );
    expect(screen.getByText("zv at 55.0 Hz")).toBeTruthy();
    expect(screen.queryByText("mzv at 48.2 Hz")).toBeNull();
    expect(screen.getByText("PICKED CONFIG")).toBeTruthy();
  });

  it("has no performance block", () => {
    const rec = { ...recommendation(), for_performance: candidate("zv", 55, { max_accel: 6000, vibrs: 0.04 }) };
    render(<RecommendationCard title="t" recommendation={rec} axisSelection={pickOf(rec, "LOW")} />);
    expect(screen.queryByText("For performance")).toBeNull();
    expect(screen.queryByText("For low vibrations")).toBeNull();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(1);
  });

  it.each([
    ["no_such_chip", "This chip has no results."],
    ["no_recommendation", "No recommendation for this axis."],
  ] as const)("shows the %s message when the axis is unavailable", (reason, message) => {
    render(<RecommendationCard title="t" recommendation={null} axisSelection={unavailable(reason)} />);
    expect(screen.getByRole("status").textContent).toBe(message);
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("shows the no-usable-X-and-Y message for Best Y with no qualifying chip", () => {
    render(<RecommendationCard title="t" recommendation={null} axisSelection={unavailable("no_qualifying_chip")} />);
    expect(screen.getByText("No chip has usable X and Y results.")).toBeTruthy();
  });

  it("shows nothing as unavailable while pending", () => {
    render(<RecommendationCard title="t" recommendation={recommendation()} axisSelection={null} />);
    expect(screen.queryByText(/No chip has usable|This chip has no results|No recommendation/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("copies the usable axis of a chip with one usable axis", () => {
    const rec = recommendation();
    render(
      <RecommendationCard title="t" recommendation={rec} axisSelection={pickOf(rec, "X ONLY CONFIG", { chip: "a" })} />,
    );
    const block = screen.getByText("X ONLY CONFIG").parentElement as HTMLElement;
    expect(within(block).getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  const withDamping = (over: Partial<FitSettings>) => ({
    ...recommendation(),
    settings: { ...settings, ...over },
  });

  it("says whether the damping ratio was estimated, fell back or was set", () => {
    const shown = (over: Partial<FitSettings>) => {
      const { unmount } = render(
        <RecommendationCard
          title="t"
          recommendation={withDamping(over)}
          axisSelection={pickOf(withDamping(over), null)}
        />,
      );
      const text = screen.getByText(/^0\.\d{3} \(/).textContent;
      unmount();
      return text;
    };
    expect(shown({ damping_ratio: 0.045, damping_source: "Estimated", resonance_freq: 48.4 })).toBe(
      "0.045 (Estimated)",
    );
    expect(shown({ damping_ratio: 0.1, damping_source: "Fallback", resonance_freq: 0 })).toBe(
      "0.100 (Fell back to 0.1)",
    );
    expect(shown({ damping_ratio: 0.08, damping_source: "Fixed", resonance_freq: null })).toBe("0.080 (Set)");
  });

  it("explains in a tooltip where the damping ratio came from", async () => {
    const hint = async (over: Partial<FitSettings>) => {
      const { unmount } = render(
        <RecommendationCard
          title="t"
          recommendation={withDamping(over)}
          axisSelection={pickOf(withDamping(over), null)}
        />,
      );
      fireEvent.focus(screen.getByRole("button", { name: "About damping ratio" }));
      const text = (await screen.findAllByText(/Hz|estimate/)).map((e) => e.textContent).join(" ");
      unmount();
      return text;
    };
    expect(await hint({ damping_source: "Estimated", resonance_freq: 48.4 })).toContain(
      "Estimated from the strongest resonance, at 48.4 Hz.",
    );
    expect(await hint({ damping_source: "Fallback", resonance_freq: 48.4 })).toContain("no estimate");
    render(
      <RecommendationCard
        title="t"
        recommendation={withDamping({ damping_source: "Fixed", resonance_freq: null })}
        axisSelection={pickOf(withDamping({ damping_source: "Fixed", resonance_freq: null }), null)}
      />,
    );
    expect(screen.queryByRole("button", { name: "About damping ratio" })).toBeNull();
  });

  it("shows no separate resonance row", () => {
    render(
      <RecommendationCard
        title="t"
        recommendation={withDamping({ damping_source: "Estimated", resonance_freq: 48.4 })}
        axisSelection={pickOf(withDamping({ damping_source: "Estimated", resonance_freq: 48.4 }), null)}
      />,
    );
    expect(screen.queryByText("Resonance")).toBeNull();
  });

  it("shows no score, which says nothing to a person", () => {
    render(
      <RecommendationCard title="t" recommendation={recommendation()} axisSelection={pickOf(recommendation(), null)} />,
    );
    expect(screen.queryByText("Score")).toBeNull();
  });

  it("shows the fit settings in a row under the result", () => {
    render(
      <RecommendationCard title="t" recommendation={recommendation()} axisSelection={pickOf(recommendation(), null)} />,
    );
    const row = screen.getByLabelText("Fit settings");
    expect(within(row).getByText("Corner velocity").nextElementSibling?.textContent).toBe(`${settings.scv} mm/s`);
    expect(within(row).getByText("Max frequency")).toBeTruthy();
    expect(within(row).queryByText("Max smoothing")).toBeNull();
    expect(within(row).queryByText("Shapers")).toBeNull();
  });

  it("adds the limits, step and shapers to the row when they are not the defaults", () => {
    const rec = {
      ...recommendation(),
      settings: { ...settings, max_smoothing: 0.1, max_vibrations: 0.05, freq_step: 0.5, shapers: ["zv", "mzv"] },
    };
    render(<RecommendationCard title="t" recommendation={rec} axisSelection={pickOf(rec, null)} />);
    const row = screen.getByLabelText("Fit settings");
    expect(within(row).getByText("0.1 mm")).toBeTruthy();
    expect(within(row).getByText("5%")).toBeTruthy();
    expect(within(row).getByText("0.5 Hz")).toBeTruthy();
    expect(within(row).getByText("zv mzv")).toBeTruthy();
  });
});
