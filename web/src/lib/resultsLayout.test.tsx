import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { parseLayout, setResultsLayout, useResultsLayout } from "@/lib/resultsLayout";

afterEach(() => {
  window.localStorage.clear();
  act(() => setResultsLayout("side-by-side"));
  window.localStorage.clear();
});

function Probe() {
  return <p>{useResultsLayout()}</p>;
}

describe("the results layout", () => {
  it("is Side by side unless the stored value says Tabs", () => {
    expect(parseLayout(null)).toBe("side-by-side");
    expect(parseLayout("nonsense")).toBe("side-by-side");
    expect(parseLayout("tabs")).toBe("tabs");
    render(<Probe />);
    expect(screen.getByText("side-by-side")).toBeTruthy();
  });

  it("keeps Tabs for someone who chose it", () => {
    window.localStorage.setItem("wobblescope-results-layout", "tabs");
    render(<Probe />);
    expect(screen.getByText("tabs")).toBeTruthy();
  });

  it("is stored, and a component that reads it follows a change", () => {
    render(<Probe />);
    act(() => setResultsLayout("side-by-side"));
    expect(screen.getByText("side-by-side")).toBeTruthy();
    expect(window.localStorage.getItem("wobblescope-results-layout")).toBe("side-by-side");
  });
});
