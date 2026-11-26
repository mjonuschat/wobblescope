import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SnippetBlock } from "./SnippetBlock";

const TEXT =
  "[input_shaper]\n# Wobblescope: Balanced, Combined (a, b), axis X\n# Result: mzv at 50.2 Hz\nshaper_type_x: mzv\nshaper_freq_x: 50.2\n";

describe("SnippetBlock", () => {
  it("shows the config text exactly as it will be copied", () => {
    const { container } = render(<SnippetBlock text={TEXT} />);
    expect(container.querySelector("pre")?.textContent).toBe(TEXT);
  });

  it("quiets the comment lines and keeps the settings in the normal colour", () => {
    const { container } = render(<SnippetBlock text={TEXT} />);
    const muted = [...container.querySelectorAll("pre span")].map((s) => s.textContent?.trim());
    expect(muted).toEqual(["# Wobblescope: Balanced, Combined (a, b), axis X", "# Result: mzv at 50.2 Hz"]);
    expect(container.querySelector("pre")?.className).not.toContain("text-muted-foreground");
  });

  it("labels the block printer.cfg and has one copy button in its header", () => {
    render(<SnippetBlock text={TEXT} />);
    expect(screen.getByText("printer.cfg")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Copy" })).toHaveLength(1);
  });
});
