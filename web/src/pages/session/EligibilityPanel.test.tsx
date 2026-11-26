import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { DatasetDecision } from "@/lib/generated/DatasetDecision";

import { analysis } from "@/test/fixtures";

import { EligibilityPanel, explainReason, verdict } from "./EligibilityPanel";

describe("explainReason", () => {
  it("puts the analysis's health reasons in plain words", () => {
    expect(explainReason("degraded capture health")).toBe("The capture looks unreliable. The health notes say why.");
  });

  it("explains an incomplete capture with what is missing", () => {
    expect(explainReason("incomplete coverage: no samples after 41 s")).toBe(
      "The capture is incomplete: no samples after 41 s",
    );
  });

  it("leaves a reason it does not know as it was written", () => {
    const rate = "samples arrive at 395 Hz, under half the 1600 Hz Klipper configures";
    expect(explainReason(rate)).toBe(rate);
  });
});

const decision = (over: Partial<DatasetDecision>): DatasetDecision => ({
  chip: "a",
  point: 0,
  decision: "Included",
  reasons: [],
  dropped: null,
  ...over,
});

describe("verdict", () => {
  it("calls an included recording with nothing to say about it good", () => {
    expect(verdict(decision({}))).toEqual({ tone: "good", headline: "Good data", detail: "" });
  });

  it("says why a recording was left out, and when it was included by the user", () => {
    expect(verdict(decision({ decision: "Excluded", reasons: ["degraded capture health"] }))).toEqual({
      tone: "bad",
      headline: "Left out",
      detail: "The capture looks unreliable. The health notes say why.",
    });
    expect(verdict(decision({ decision: "Overridden", reasons: ["degraded capture health"] })).headline).toBe(
      "Included at your request",
    );
  });
});

function panel(
  over: Partial<DatasetDecision>[],
  extra: { readOnly?: boolean; onChange?: (o: string[]) => void; failures?: boolean } = {},
) {
  const a = analysis();
  a.eligibility.decisions = over.map((o) => decision(o));
  if (extra.failures) a.failures = [{ chip: "b", point: 0, error: "decoder gave up" }];
  return render(
    <EligibilityPanel
      analysis={a}
      probePoints={[{ position: null }]}
      overrides={[]}
      onOverridesChange={extra.onChange}
      readOnly={extra.readOnly}
    />,
  );
}

describe("EligibilityPanel", () => {
  it("renders nothing when all data is good", () => {
    const { container } = panel([{ chip: "a" }, { chip: "b" }]);
    expect(container.textContent).toBe("");
  });

  it("shows only the chips that need attention", () => {
    panel([{ chip: "a" }, { chip: "b", decision: "Excluded", reasons: ["degraded capture health"] }]);
    const block = screen.getByRole("group", { name: "Data quality" });
    expect(block.textContent).toContain("b: Left out");
    expect(block.textContent).toContain("The capture looks unreliable");
    expect(block.textContent).not.toContain("a:");
    expect(block.textContent).not.toContain("Good data");
  });

  it("keeps the include anyway checkbox beside the results and read-only on a saved result", () => {
    const onChange = vi.fn();
    const rows = [{ chip: "b", decision: "Excluded" as const, reasons: ["degraded capture health"] }];
    const { unmount } = panel(rows, { onChange });
    fireEvent.click(screen.getByRole("checkbox", { name: "Include b anyway" }));
    expect(onChange).toHaveBeenCalledWith(["b"]);
    unmount();
    panel(rows, { readOnly: true, onChange });
    const box = screen.getByRole("checkbox", { name: "Include b anyway" });
    expect(box.hasAttribute("disabled") || box.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("shows an analysis failure", () => {
    panel([{ chip: "a" }], { failures: true });
    expect(screen.getByRole("group", { name: "Data quality" }).textContent).toContain(
      "b at point 0 could not be processed: decoder gave up",
    );
  });
});
