import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { Selection } from "@/lib/generated/Selection";

import { SelectionControls } from "./SelectionControls";

const selection = (over: Partial<Selection> = {}): Selection => ({
  profile: "balanced",
  choice: "combined",
  best_y: null,
  axes: [],
  ...over,
});

function setup(over: Partial<Parameters<typeof SelectionControls>[0]> = {}) {
  const onProfile = vi.fn();
  const onChoice = vi.fn();
  render(
    <SelectionControls
      profile="balanced"
      choice="combined"
      chips={["Carto", "NHSB"]}
      selection={null}
      onProfile={onProfile}
      onChoice={onChoice}
      {...over}
    />,
  );
  return { onProfile, onChoice };
}

const profile = () => screen.getByRole("combobox", { name: "Profile" });
const chip = () => screen.getByRole("combobox", { name: "Chip" });

describe("SelectionControls", () => {
  it("puts Profile before Chip", () => {
    setup();
    expect(profile().compareDocumentPosition(chip()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(profile()).getByText("Balanced")).toBeTruthy();
  });

  it("profile is a select whose options carry a description", () => {
    setup();
    fireEvent.click(profile());
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "BalancedLowest vibrations and smoothing",
      "PerformanceHighest acceleration under 5% vibrations",
      "RethonanceLeast vibrations, never ZV",
    ]);
  });

  it("gives both selects the same height and minimum width", () => {
    setup();
    expect(profile().className).toContain("min-w-40");
    expect(chip().className).toContain("min-w-40");
    expect(profile().getAttribute("data-size")).toBe(chip().getAttribute("data-size"));
  });

  it("shows Best Y with the chosen chip", () => {
    setup({ choice: "best_y", selection: selection({ choice: "best_y", best_y: "NHSB" }) });
    expect(within(chip()).getByText("Best Y (NHSB)")).toBeTruthy();
  });

  it("shows plain Best Y before a chip is chosen", () => {
    setup({ choice: "best_y" });
    expect(within(chip()).getByText("Best Y")).toBeTruthy();
  });

  it("lists Combined, Best Y and every chip", () => {
    setup();
    fireEvent.click(chip());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "CombinedWorst measured vibrations",
      "Best YLeast Y vibrations",
      "Carto",
      "NHSB",
    ]);
  });

  it("choosing a chip calls onChoice with it", async () => {
    const { onChoice, onProfile } = setup();
    fireEvent.click(chip());
    const option = screen.getByRole("option", { name: "NHSB" });
    fireEvent.keyDown(option, { key: "Enter" });
    await waitFor(() => expect(onChoice).toHaveBeenCalledWith({ chip: "NHSB" }));
    expect(onProfile).not.toHaveBeenCalled();
  });

  it("shows a stored chip that is not offered as unavailable and keeps it selected", () => {
    const { onChoice } = setup({ choice: { chip: "Gone" } });
    expect(within(chip()).getByText("Gone (unavailable)")).toBeTruthy();
    fireEvent.click(chip());
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "CombinedWorst measured vibrations",
      "Best YLeast Y vibrations",
      "Carto",
      "NHSB",
      "Gone (unavailable)",
    ]);
    expect(onChoice).not.toHaveBeenCalled();
  });

  it("changing the profile calls onProfile only", async () => {
    const { onProfile, onChoice } = setup();
    fireEvent.click(profile());
    fireEvent.keyDown(screen.getByRole("option", { name: /Rethonance/ }), { key: "Enter" });
    await waitFor(() => expect(onProfile).toHaveBeenCalledWith("rethonance"));
    expect(onChoice).not.toHaveBeenCalled();
  });

  it("disables both controls", () => {
    setup({ disabled: true });
    for (const control of [profile(), chip()]) {
      expect(control.hasAttribute("disabled") || control.getAttribute("aria-disabled") === "true").toBe(true);
    }
  });
});
