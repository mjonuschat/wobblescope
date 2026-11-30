import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MaxFrequencyPicker } from "./MaxFrequencyPicker";

describe("MaxFrequencyPicker", () => {
  it("says the range is the highest frequency analysed", async () => {
    render(<MaxFrequencyPicker value={1000} onChange={vi.fn()} />);
    fireEvent.focus(screen.getByRole("button", { name: "About frequency range" }));
    expect(
      await screen.findByText("The highest frequency the profile analyses. Vibration above it is left out."),
    ).toBeTruthy();
  });
});
