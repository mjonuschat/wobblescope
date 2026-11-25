import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PreferencesMenu } from "./PreferencesMenu";
import { ThemeProvider } from "./ThemeProvider";

const defaultProfile = {
  value: "balanced",
  options: [
    { value: "balanced", label: "Balanced" },
    { value: "rethonance", label: "Rethonance" },
  ],
  onChange: vi.fn(),
};

function open(props: Parameters<typeof PreferencesMenu>[0]) {
  render(
    <ThemeProvider storageKey="test-theme">
      <PreferencesMenu {...props} />
    </ThemeProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Preferences" }));
}

describe("the preferences menu default profile group", () => {
  it("is left out when no default profile is given", async () => {
    open({});
    await screen.findByRole("menuitemradio", { name: "Dark" });
    expect(screen.queryByText("Default profile")).toBeNull();
  });

  it("offers the given profiles with the current one chosen, and reports a change", async () => {
    open({ defaultProfile });
    expect((await screen.findByRole("menuitemradio", { name: "Balanced" })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Rethonance" }));
    expect(defaultProfile.onChange).toHaveBeenCalledWith("rethonance");
  });
});
