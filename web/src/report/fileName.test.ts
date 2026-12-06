import { describe, expect, it } from "vitest";

import { reportFileName } from "./fileName";

describe("reportFileName", () => {
  it("collapses punctuation and separators to a single dash", () => {
    expect(reportFileName("Buster X/Y: after belts", "png", new Date(2026, 11, 5))).toBe(
      "wobblescope-Buster-X-Y-after-belts-2026-12-05.png",
    );
  });

  it("keeps letters outside the ASCII range", () => {
    expect(reportFileName("Ölwanne", "pdf", new Date(2026, 11, 5))).toBe("wobblescope-Ölwanne-2026-12-05.pdf");
  });

  it("collapses a run of non-word characters into one dash and trims the ends", () => {
    expect(reportFileName('a "quoted"  name', "png", new Date(2026, 11, 5))).toBe(
      "wobblescope-a-quoted-name-2026-12-05.png",
    );
  });

  it("falls back to 'report' when the stem sanitises to empty", () => {
    expect(reportFileName("!!!", "png", new Date(2026, 11, 5))).toBe("wobblescope-report-2026-12-05.png");
  });

  it("cuts a stem longer than 80 characters before the date", () => {
    const stem = "A".repeat(200);
    expect(reportFileName(stem, "png", new Date(2026, 11, 5))).toBe(`wobblescope-${"A".repeat(80)}-2026-12-05.png`);
  });
});
