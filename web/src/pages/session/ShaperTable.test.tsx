import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { candidate } from "@/test/fixtures";
import type { Recommendation } from "@/lib/generated/Recommendation";
import { recommendation } from "@/test/fixtures";

import { ShaperTable } from "./ShaperTable";

describe("ShaperTable", () => {
  it("lists every shaper, highlights the recommended one and shows vibrations as a percent", () => {
    const best = candidate("mzv", 48.2, { vibrs: 0.032 });
    const rec: Recommendation = {
      ...recommendation(best),
      all: [
        candidate("zv", 55, { vibrs: 0.1 }),
        best,
        candidate("ei", 52),
        candidate("2hump_ei", 60),
        candidate("3hump_ei", 75),
      ],
    };
    render(<ShaperTable recommendation={rec} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows).toHaveLength(5);
    const highlighted = rows.filter((r) => r.getAttribute("data-best") === "true");
    expect(highlighted).toHaveLength(1);
    expect(highlighted[0].textContent).toContain("mzv");
    expect(highlighted[0].textContent).toContain("48.2 Hz");
    expect(highlighted[0].textContent).toContain("3.2%");
  });

  it("has a copy button on each row that copies that shaper's snippet", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    try {
      const rec = recommendation();
      render(<ShaperTable recommendation={rec} snippets={["snippet zv", "snippet mzv"]} />);
      const buttons = screen.getAllByRole("button", { name: "Copy" });
      expect(buttons).toHaveLength(rec.all.length);
      fireEvent.click(buttons[0]);
      await waitFor(() => expect(writeText).toHaveBeenCalledWith("snippet zv"));
    } finally {
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    }
  });

  it("copies through execCommand when the page has no clipboard API", async () => {
    const exec = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    try {
      render(<ShaperTable recommendation={recommendation()} snippets={["snippet zv"]} />);
      fireEvent.click(screen.getAllByRole("button", { name: "Copy" })[0]);
      await waitFor(() => expect(exec).toHaveBeenCalledWith("copy"));
      expect(await screen.findByText("Copied")).toBeTruthy();
    } finally {
      Object.defineProperty(document, "execCommand", { value: undefined, configurable: true });
    }
  });

  it("lists a shaper that was not fitted with a warning and no copy button", () => {
    const rec = { ...recommendation(), unfitted: [{ name: "3hump_ei", max_damping: 0.2 }] };
    render(<ShaperTable recommendation={rec} snippets={["a", "b"]} />);
    const row = screen.getAllByRole("row").find((r) => r.getAttribute("data-unfitted") === "true");
    expect(row?.textContent).toContain("3hump_ei");
    expect(
      within(row as HTMLElement).getByRole("img", { name: /^3hump_ei not fitted: damping ratio .* limit of 0.2$/ }),
    ).toBeTruthy();
    expect(within(row as HTMLElement).queryByRole("button", { name: "Copy" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(rec.all.length);
    expect(
      within(row as HTMLElement)
        .getByRole("img")
        .getAttribute("tabindex"),
    ).toBe("0");
  });

  it("marks the recommended row and no performance row", () => {
    const rec = { ...recommendation(), for_performance: candidate("zv", 55) };
    render(<ShaperTable recommendation={rec} />);
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows.map((r) => r.getAttribute("data-best"))).toEqual(["false", "true"]);
    expect(rows.some((r) => r.hasAttribute("data-performance"))).toBe(false);
    expect(screen.queryByText("for performance")).toBeNull();
  });

  it("has no copy buttons without snippets", () => {
    render(<ShaperTable recommendation={recommendation()} />);
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });
});
