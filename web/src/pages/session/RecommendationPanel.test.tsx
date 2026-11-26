import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Analysis } from "@/lib/generated/Analysis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { FitSettings } from "@/lib/generated/FitSettings";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";
import { analysis, candidate, recommendation, settings } from "@/test/fixtures";

import { RecommendationPanel } from "./RecommendationPanel";

function pickOf(
  axis: "X" | "Y",
  rec: Recommendation,
  snippet: string | null,
  over: Partial<AxisSelection> = {},
): AxisSelection {
  return {
    axis,
    chip: null,
    pick: { name: rec.best.name, freq: rec.best.freq },
    contributors: [],
    snippet,
    unavailable: null,
    ...over,
  };
}

const unavailable = (axis: "X" | "Y", reason: NonNullable<AxisSelection["unavailable"]>): AxisSelection => ({
  axis,
  chip: null,
  pick: null,
  contributors: [],
  snippet: null,
  unavailable: reason,
});

const analysisWith = (rec: Recommendation): Analysis => ({ ...analysis(), worst_case: rec });

const selectionOf = (axes: AxisSelection[], over: Partial<Selection> = {}): Selection => ({
  profile: "balanced",
  choice: "combined",
  best_y: null,
  axes,
  ...over,
});

interface Setup {
  selection?: Selection | null;
  rec?: Recommendation;
  yRec?: Recommendation;
  axes?: ("X" | "Y")[];
  pending?: boolean;
  selectionFailed?: boolean;
  profile?: "balanced" | "performance" | "rethonance";
  choice?: SourceChoice;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
}

/** A panel whose axes both pick the best shaper of the recommendation unless told otherwise. */
function show({
  rec = recommendation(),
  yRec = rec,
  selection,
  axes = ["X", "Y"],
  pending = false,
  selectionFailed = false,
  profile = "balanced",
  choice = "combined",
  actions,
  footer,
}: Setup = {}) {
  const sel =
    selection === undefined
      ? selectionOf([pickOf("X", rec, "[input_shaper]\nX LINES\n"), pickOf("Y", yRec, "[input_shaper]\nY LINES\n")])
      : selection;
  const result = render(
    <RecommendationPanel
      axes={axes.map((axis) => ({ axis, analysis: analysisWith(axis === "X" ? rec : yRec) }))}
      profile={profile}
      choice={choice}
      chips={["a", "b"]}
      selection={sel}
      pending={pending}
      selectionFailed={selectionFailed}
      onProfile={vi.fn()}
      onChoice={vi.fn()}
      probePoints={[]}
      actions={actions}
      footer={footer}
    />,
  );
  return result;
}

const rowOf = (axis: string) => screen.getByRole("group", { name: `Axis ${axis}` });

describe("RecommendationPanel", () => {
  it("shows both axes in one panel", () => {
    show({ rec: recommendation(candidate("mzv", 50.2)), yRec: recommendation(candidate("ei", 36.2)) });
    expect(screen.getAllByRole("region", { name: "Recommended input shaper" })).toHaveLength(1);
    expect(within(rowOf("X")).getByText("mzv at 50.2 Hz")).toBeTruthy();
    expect(within(rowOf("Y")).getByText("ei at 36.2 Hz")).toBeTruthy();
  });

  it("hides an axis the session never had", () => {
    const rec = recommendation();
    show({ axes: ["X"], selection: selectionOf([pickOf("X", rec, null), unavailable("Y", "no_axis")]) });
    expect(screen.queryByRole("group", { name: "Axis Y" })).toBeNull();
    expect(screen.getByRole("group", { name: "Axis X" })).toBeTruthy();
  });

  it("shows the reason for an axis the session has but that has no results", () => {
    const rec = recommendation();
    show({ selection: selectionOf([pickOf("X", rec, null), unavailable("Y", "no_axis")]) });
    expect(within(rowOf("Y")).getByRole("status").textContent).toBe("This session has no results for this axis.");
  });

  it.each([
    ["no_such_chip", "This chip has no results."],
    ["no_recommendation", "No recommendation for this axis."],
  ] as const)("shows the %s message when an axis is unavailable", (reason, message) => {
    const rec = recommendation();
    show({ selection: selectionOf([unavailable("X", reason), pickOf("Y", rec, null)]) });
    expect(within(rowOf("X")).getByRole("status").textContent).toBe(message);
  });

  it("shows the unavailable reason for Best Y with no qualifying chip", () => {
    show({
      choice: "best_y",
      selection: selectionOf([unavailable("X", "no_qualifying_chip"), unavailable("Y", "no_qualifying_chip")], {
        choice: "best_y",
      }),
    });
    expect(screen.getAllByText("No chip has usable X and Y results.")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("shows a status and no result while the selection is pending", () => {
    show({ pending: true, selection: null });
    expect(screen.getAllByRole("status").map((s) => s.textContent)).toEqual([
      "Choosing the recommendation…",
      "Choosing the recommendation…",
    ]);
    expect(screen.getAllByRole("status")[0].getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByText(/ at \d+\.\d Hz/)).toBeNull();
    expect(screen.queryByText(/This session has no results/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("treats an axis still being analysed as pending, not unavailable", () => {
    const rec = recommendation();
    render(
      <RecommendationPanel
        axes={[
          { axis: "X", analysis: analysisWith(rec) },
          { axis: "Y", analysis: null, analysing: true },
        ]}
        profile="balanced"
        choice="combined"
        chips={["a"]}
        selection={selectionOf([pickOf("X", rec, "[input_shaper]\nX\n"), unavailable("Y", "no_axis")])}
        pending={false}
        onProfile={vi.fn()}
        onChoice={vi.fn()}
        probePoints={[]}
      />,
    );
    expect(within(rowOf("Y")).getByRole("status").textContent).toBe("Choosing the recommendation…");
    expect(within(rowOf("X")).getByText("mzv at 48.2 Hz")).toBeTruthy();
    expect(screen.getByText(/X$/, { selector: "pre" })).toBeTruthy();
  });

  it("says the selection failed for the whole panel and keeps the controls", () => {
    show({ selectionFailed: true, selection: null });
    expect(screen.getByRole("alert").textContent).toBe("Could not compute the recommendation.");
    expect(screen.getByRole("combobox", { name: "Profile" })).toBeTruthy();
    expect(screen.getByRole("combobox", { name: "Chip" })).toBeTruthy();
    expect(screen.queryByRole("group", { name: /Axis/ })).toBeNull();
  });

  it("shows the max acceleration to the nearest 100 like Klipper", () => {
    show({ rec: recommendation(candidate("mzv", 48.2, { max_accel: 4537 })) });
    expect(screen.getAllByText("4500 mm/s²")).toHaveLength(2);
  });

  it("lists each chip behind a worst case, the one that sets it first and the others muted", () => {
    const a = analysis();
    a.worst_case_vibrations = [
      { chip: "a", point: 0, vibrs: 0.01 },
      { chip: "b", point: 0, vibrs: 0.032 },
    ];
    render(
      <RecommendationPanel
        axes={[{ axis: "X", analysis: a }]}
        profile="balanced"
        choice="combined"
        chips={["a", "b"]}
        selection={selectionOf([pickOf("X", a.worst_case as Recommendation, null), unavailable("Y", "no_axis")])}
        pending={false}
        onProfile={vi.fn()}
        onChoice={vi.fn()}
        probePoints={[]}
      />,
    );
    const field = screen.getByText("Remaining vibrations").parentElement as HTMLElement;
    const items = within(field).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual(["3.2% (b)", "1.0% (a)"]);
    expect(items.map((i) => i.getAttribute("data-limiting"))).toEqual(["true", "false"]);
    expect(items[0].className).not.toContain("text-muted-foreground");
    expect(items[1].className).toContain("text-muted-foreground");
  });

  it("keeps every chip that ties for the worst value in the normal colour", () => {
    const a = analysis();
    a.worst_case_vibrations = [
      { chip: "a", point: 0, vibrs: 0.02 },
      { chip: "b", point: 0, vibrs: 0.02 },
      { chip: "c", point: 0, vibrs: 0.005 },
    ];
    render(
      <RecommendationPanel
        axes={[{ axis: "X", analysis: a }]}
        profile="balanced"
        choice="combined"
        chips={["a", "b", "c"]}
        selection={selectionOf([pickOf("X", a.worst_case as Recommendation, null), unavailable("Y", "no_axis")])}
        pending={false}
        onProfile={vi.fn()}
        onChoice={vi.fn()}
        probePoints={[]}
      />,
    );
    const items = within(screen.getByText("Remaining vibrations").parentElement as HTMLElement).getAllByRole(
      "listitem",
    );
    expect(items.map((i) => i.getAttribute("data-limiting"))).toEqual(["true", "true", "false"]);
  });

  it("shows no per-chip list for a chip choice", () => {
    show({ choice: { chip: "a" } });
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("warns once when the best shaper is at the highest frequency tried", () => {
    show({ rec: { ...recommendation(candidate("mzv", 149.8)), best_at_search_limit: true }, axes: ["X"] });
    expect(screen.getAllByText(/highest frequency tried/)).toHaveLength(1);
    expect(screen.getByText(/higher end frequency/)).toBeTruthy();
    expect(screen.queryByText(/Axis X:/)).toBeNull();
  });

  it("names the axis in the warning when both axes show it", () => {
    show({ rec: { ...recommendation(candidate("mzv", 149.8)), best_at_search_limit: true } });
    expect(screen.getByText(/Axis X: The best shaper/)).toBeTruthy();
    expect(screen.getByText(/Axis Y: The best shaper/)).toBeTruthy();
  });

  it("shows no warning when the best shaper is inside the range", () => {
    show();
    expect(screen.queryByText(/highest frequency tried/)).toBeNull();
  });

  it("explains the max acceleration in a tooltip on its label", async () => {
    show({ axes: ["X"] });
    expect(screen.queryByText(/not a limit of your printer/)).toBeNull();
    fireEvent.focus(screen.getByRole("button", { name: "About max acceleration" }));
    expect(await screen.findByText(/not a limit of your printer/)).toBeTruthy();
  });

  it("puts the figures of an axis in one row", () => {
    show({ axes: ["X"] });
    const row = screen.getByText("Remaining vibrations").closest("dl");
    expect(row).toBe(screen.getByText("Damping ratio").closest("dl"));
    expect(row).toBe(screen.getByText("Max acceleration").closest("dl"));
    expect(row).toBe(screen.getByText("Smoothing").closest("dl"));
  });

  it("shows no fit settings, which the Fit settings panel and the config comment carry", () => {
    show();
    expect(screen.queryByText("Corner velocity")).toBeNull();
    expect(screen.queryByLabelText("Fit settings")).toBeNull();
  });

  const withDamping = (over: Partial<FitSettings>) => ({ ...recommendation(), settings: { ...settings, ...over } });

  it("says whether the damping ratio was estimated, fell back or was set", () => {
    const shown = (over: Partial<FitSettings>) => {
      const { unmount } = show({ rec: withDamping(over), axes: ["X"] });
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
    show({ rec: withDamping({ damping_source: "Estimated", resonance_freq: 48.4 }), axes: ["X"] });
    fireEvent.focus(screen.getByRole("button", { name: "About damping ratio" }));
    expect(await screen.findByText("Estimated from the strongest resonance, at 48.4 Hz.")).toBeTruthy();
  });

  it("gives a fixed damping ratio no note", () => {
    show({ rec: withDamping({ damping_source: "Fixed", resonance_freq: null }), axes: ["X"] });
    expect(screen.queryByRole("button", { name: "About damping ratio" })).toBeNull();
  });

  it("shows the picked candidate", () => {
    const rec = recommendation();
    const zv = rec.all[0];
    show({
      rec,
      selection: selectionOf([
        pickOf("X", rec, "PICKED", { pick: { name: zv.name, freq: zv.freq } }),
        unavailable("Y", "no_axis"),
      ]),
      axes: ["X"],
    });
    expect(screen.getByText("zv at 55.0 Hz")).toBeTruthy();
    expect(screen.queryByText("mzv at 48.2 Hz")).toBeNull();
  });

  it("one config block with a single copy button", () => {
    show();
    const pre = screen.getByText(/X LINES/, { selector: "pre" });
    expect(pre.textContent).toBe("[input_shaper]\nX LINES\nY LINES\n");
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(1);
    expect(within(pre.parentElement as HTMLElement).getByRole("button", { name: "Copy" })).toBeTruthy();
  });

  it("a chip with one usable axis still copies that axis", () => {
    const rec = recommendation();
    show({
      choice: { chip: "a" },
      selection: selectionOf([pickOf("X", rec, "X ONLY CONFIG", { chip: "a" }), unavailable("Y", "no_such_chip")], {
        choice: { chip: "a" },
      }),
    });
    const block = screen.getByText("X ONLY CONFIG").parentElement as HTMLElement;
    expect(within(block).getByRole("button", { name: "Copy" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(1);
  });

  it("shows no config when neither axis has a snippet", () => {
    const rec = recommendation();
    show({
      selection: selectionOf([unavailable("X", "no_recommendation"), unavailable("Y", "no_recommendation")]),
      rec,
    });
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("renders the actions in the header and the footer below the config", () => {
    show({ actions: <button type="button">Back to saved</button>, footer: <p>FOOTER</p> });
    const panel = screen.getByRole("region", { name: "Recommended input shaper" });
    expect(within(panel).getByRole("button", { name: "Back to saved" })).toBeTruthy();
    const pre = screen.getByText(/X LINES/, { selector: "pre" });
    expect(pre.compareDocumentPosition(screen.getByText("FOOTER")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
