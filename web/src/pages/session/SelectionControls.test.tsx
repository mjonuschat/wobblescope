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

const chip = () => screen.getByRole("combobox", { name: "Chip" });

describe("SelectionControls", () => {
  it("puts Profile before Chip", () => {
    setup();
    const profile = screen.getByRole("group", { name: "Profile" });
    expect(profile.compareDocumentPosition(chip()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(
      within(profile)
        .getAllByRole("button")
        .map((b) => b.textContent),
    ).toEqual(["Balanced", "Performance", "Rethonance"]);
    expect(within(profile).getByRole("button", { name: "Balanced" }).getAttribute("aria-pressed")).toBe("true");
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
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Combined", "Best Y", "Carto", "NHSB"]);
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
      "Combined",
      "Best Y",
      "Carto",
      "NHSB",
      "Gone (unavailable)",
    ]);
    expect(onChoice).not.toHaveBeenCalled();
  });

  it("changing the profile calls onProfile only", () => {
    const { onProfile, onChoice } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Rethonance" }));
    expect(onProfile).toHaveBeenCalledWith("rethonance");
    expect(onChoice).not.toHaveBeenCalled();
  });

  it("disables both controls", () => {
    setup({ disabled: true });
    expect((screen.getByRole("button", { name: "Performance" }) as HTMLButtonElement).disabled).toBe(true);
    expect(chip().hasAttribute("disabled") || chip().getAttribute("aria-disabled") === "true").toBe(true);
  });
});
