import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createQueryClient } from "@/lib/api/queries";
import type { BeltSide } from "@/lib/generated/BeltSide";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import type { BeltsResult } from "@/lib/generated/BeltsResult";
import { beltSpectrum, beltsComparison, beltsResult, twoAxisMeta, xzBeltsMeta } from "@/test/fixtures";

import type { Header } from "../SessionResults";
import { BeltResults } from "./BeltResults";

const fake = vi.hoisted(() => ({ analyze: vi.fn(), spectrogram: vi.fn(), belts: vi.fn(), forget: vi.fn() }));
const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
const exportBeltsReportMock = vi.hoisted(() => vi.fn());

vi.mock("@/analysis/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/analysis/client")>()),
  getAnalysisClient: () => fake,
}));
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label, option }: { label: string; option: { yAxis?: { max?: number } } }) => (
    <div role="img" aria-label={label} data-ymax={option.yAxis?.max} />
  ),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/report/exportReport", () => ({ exportBeltsReport: exportBeltsReportMock }));

const side = (over: Partial<BeltSide> = {}): BeltSide => ({
  present: true,
  decision: null,
  failure: null,
  spectrum: beltSpectrum(),
  ...over,
});
const absent = (): BeltSide => side({ present: false, spectrum: null });

function oneBelt(present: "a" | "b", chip = "adxl345"): BeltsAnalysis {
  return {
    chip,
    point: 0,
    belt_a: present === "a" ? side() : absent(),
    belt_b: present === "b" ? side() : absent(),
    result: null,
    core_version: "0.0.0",
  };
}

const header: Header = (_save, summary) => (
  <section aria-label="Test result">
    <h2>Result</h2>
    {summary}
  </section>
);

function renderView(meta = twoAxisMeta()) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<BeltResults id="s1" meta={meta} header={header} />, { wrapper });
}

beforeEach(() => {
  fake.belts.mockReset();
  toast.error.mockReset();
  exportBeltsReportMock.mockReset();
  exportBeltsReportMock.mockResolvedValue(undefined);
});

describe("the belt view", () => {
  it("it_shows_overlay_scatter_table_similarity_and_health", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    expect(await screen.findByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Cross-belt scatter of adxl345" })).toBeTruthy();
    expect(screen.getByText("Estimated similarity").nextElementSibling?.textContent).toBe("87.7%");
    expect(screen.getByText("Mechanical health").nextElementSibling?.textContent).toBe("Good (experimental)");
    const rows = screen.getAllByRole("row");
    expect(
      within(rows[0])
        .getAllByRole("columnheader")
        .map((c) => c.textContent),
    ).toEqual(["Peaks", "Frequency delta", "Amplitude delta"]);
    expect(
      within(rows[1])
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["α", "0.0 Hz", "0.0 %"]);
    expect(
      within(rows[2])
        .getAllByRole("cell")
        .map((c) => c.textContent),
    ).toEqual(["β", "50.0 Hz", "12.3 %"]);
  });

  const imbalanceRow = () => screen.getByText("Belt level").nextElementSibling?.textContent;
  const withImbalance = (imbalance: BeltsResult["imbalance"]) =>
    fake.belts.mockResolvedValue(beltsComparison("adxl345", beltsResult({ imbalance })));

  it("shows the median ratio, range and stronger belt", async () => {
    withImbalance({ state: "Found", figure: 0.5, lo_hz: 115, hi_hz: 145, stronger: "B" });
    renderView();
    await screen.findByText("Belt level");
    expect(imbalanceRow()).toBe("Belt B has a median of 2.0x belt A's power from 115 to 145 Hz");
  });

  it("says no sustained imbalance found", async () => {
    withImbalance({ state: "NoneFound", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null });
    renderView();
    await screen.findByText("Belt level");
    expect(imbalanceRow()).toBe("No sustained imbalance found. The health score is not scaled.");
  });

  it("says the level balance is unavailable and the health score is not scaled", async () => {
    withImbalance({ state: "Unavailable", figure: 1, lo_hz: 0, hi_hz: 0, stronger: null });
    renderView();
    await screen.findByText("Belt level");
    expect(imbalanceRow()).toBe("Level balance unavailable. The health score is not scaled.");
  });

  it("says no power in belt X in most of this range", async () => {
    withImbalance({ state: "Found", figure: 0, lo_hz: 115, hi_hz: 145, stronger: "B" });
    renderView();
    await screen.findByText("Belt level");
    expect(imbalanceRow()).toBe("There is no power in belt A in most of this range, 115 to 145 Hz");
  });

  it("a_nan_similarity_shows_a_dash", async () => {
    fake.belts.mockResolvedValue(
      beltsComparison("adxl345", beltsResult({ similarity: Number.NaN, health: "Unknown" })),
    );
    renderView();
    expect((await screen.findByText("Estimated similarity")).nextElementSibling?.textContent).toBe("\u2013");
    expect(screen.getByText("Mechanical health").nextElementSibling?.textContent).toBe("Unknown (experimental)");
    expect(screen.queryByText(/NaN/)).toBeNull();
  });

  it("the_similarity_is_in_the_top_card_and_not_in_the_belt_frequency_profile_card", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    await screen.findByRole("img", { name: "Belt overlay of adxl345" });
    const top = screen.getByRole("region", { name: "Test result" });
    expect(within(top).getByText("Estimated similarity")).toBeTruthy();
    expect(within(top).getByText("Mechanical health")).toBeTruthy();
    const comparison = screen.getByRole("region", { name: "Belt frequency profile of ADXL345" });
    expect(within(comparison).queryByText("Estimated similarity")).toBeNull();
    expect(within(comparison).queryByText("Mechanical health")).toBeNull();
  });

  it("a_comparison_shows_the_frequency_profile_card_and_the_cross_belt_card_in_order", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    const profile = await screen.findByRole("region", { name: "Belt frequency profile of ADXL345" });
    const cross = await screen.findByRole("region", { name: "Cross-belt comparison of ADXL345" });
    expect(within(profile).getByText("Belt frequency profile")).toBeTruthy();
    expect(within(profile).queryByRole("tab")).toBeNull();
    expect(within(profile).getByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    expect(within(profile).queryByRole("img", { name: /scatter/ })).toBeNull();
    expect(within(cross).getByText("Cross-belt comparison")).toBeTruthy();
    expect(within(cross).getByRole("img", { name: "Cross-belt scatter of adxl345" })).toBeTruthy();
    const top = screen.getByRole("region", { name: "Test result" });
    expect(within(top).getByRole("tab", { name: "ADXL345" })).toBeTruthy();
    expect(top.compareDocumentPosition(profile) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(profile.compareDocumentPosition(cross) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the_unpaired_message_is_in_the_cross_belt_card_above_the_scatter", async () => {
    fake.belts.mockResolvedValue(beltsComparison("adxl345", beltsResult({ offsets: [] })));
    renderView();
    const cross = await screen.findByRole("region", { name: "Cross-belt comparison of ADXL345" });
    const message = within(cross).getByText("No peaks were paired across the belts.");
    const scatter = within(cross).getByRole("img", { name: /scatter/ });
    expect(message.compareDocumentPosition(scatter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const profile = screen.getByRole("region", { name: "Belt frequency profile of ADXL345" });
    expect(within(profile).queryByText("No peaks were paired across the belts.")).toBeNull();
  });

  it("a_one_belt_session_renders_only_the_frequency_profile_card", async () => {
    fake.belts.mockResolvedValue(oneBelt("a"));
    renderView();
    await screen.findByText("Belt B was not recorded.");
    expect(screen.getByRole("region", { name: "Belt frequency profile of ADXL345" })).toBeTruthy();
    expect(screen.queryByText("Cross-belt comparison")).toBeNull();
    expect(screen.queryByRole("region", { name: /Cross-belt/ })).toBeNull();
  });

  it("switching_chips_updates_both_cards", async () => {
    fake.belts.mockImplementation(async ({ chip }: { chip: string }) => beltsComparison(chip));
    renderView();
    await screen.findByRole("region", { name: "Cross-belt comparison of ADXL345" });
    fireEvent.click(screen.getByRole("tab", { name: "LIS2DW EBB36" }));
    const profile = await screen.findByRole("region", { name: "Belt frequency profile of LIS2DW EBB36" });
    const cross = await screen.findByRole("region", { name: "Cross-belt comparison of LIS2DW EBB36" });
    expect(within(profile).getByRole("img", { name: "Belt overlay of lis2dw ebb36" })).toBeTruthy();
    expect(within(cross).getByRole("img", { name: "Cross-belt scatter of lis2dw ebb36" })).toBeTruthy();
  });

  it("a_belt_a_only_session_says_belt_b_was_not_recorded_and_shows_belt_a", async () => {
    fake.belts.mockResolvedValue(oneBelt("a"));
    renderView();
    expect((await screen.findByText("Belt B was not recorded.")).getAttribute("role")).toBe("status");
    expect(screen.getByRole("img", { name: "Belt A (axis 1,-1) of adxl345" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /overlay|scatter/ })).toBeNull();
    expect(screen.queryByText("Belt A was not recorded.")).toBeNull();
    expect(screen.queryByText("Estimated similarity")).toBeNull();
    expect(screen.queryByText("Mechanical health")).toBeNull();
  });

  it("a_belt_b_only_session_says_belt_a_was_not_recorded_and_shows_belt_b", async () => {
    fake.belts.mockResolvedValue(oneBelt("b"));
    renderView();
    expect(await screen.findByText("Belt A was not recorded.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Belt B (axis 1, 1) of adxl345" })).toBeTruthy();
    expect(screen.queryByText("Belt B was not recorded.")).toBeNull();
  });

  it("a_chip_with_one_belt_shows_the_missing_side", async () => {
    fake.belts.mockImplementation(async ({ chip }: { chip: string }) =>
      chip === "adxl345" ? beltsComparison(chip) : oneBelt("a", chip),
    );
    renderView();
    await screen.findByRole("img", { name: "Belt overlay of adxl345" });
    fireEvent.click(screen.getByRole("tab", { name: "LIS2DW EBB36" }));
    expect(await screen.findByText("Belt B was not recorded.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Belt A (axis 1,-1) of lis2dw ebb36" })).toBeTruthy();
  });

  it("an_excluded_chip_shows_its_reason_and_can_be_included", async () => {
    const excluded = side({
      spectrum: null,
      decision: {
        chip: "adxl345",
        point: 0,
        decision: "Excluded",
        reasons: ["the recording is clipped"],
        dropped: null,
      },
    });
    fake.belts.mockImplementation(async (job: { includeExcluded: boolean }) =>
      job.includeExcluded ? beltsComparison() : { ...oneBelt("b"), belt_a: excluded },
    );
    renderView();
    expect(await screen.findByText(/Belt A could not be used: the recording is clipped/)).toBeTruthy();
    expect(screen.queryByText("Estimated similarity")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Include belt A anyway" }));
    expect(await screen.findByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    expect(fake.belts.mock.calls.at(-1)?.[0]).toMatchObject({ includeExcluded: true });
  });

  it("including_an_excluded_recording_applies_to_that_chip_only", async () => {
    const excluded = side({
      spectrum: null,
      decision: { chip: "adxl345", point: 0, decision: "Excluded", reasons: ["clipped"], dropped: null },
    });
    fake.belts.mockImplementation(async ({ chip, includeExcluded }: { chip: string; includeExcluded: boolean }) =>
      includeExcluded ? beltsComparison(chip) : { ...oneBelt("b", chip), belt_a: excluded },
    );
    renderView();
    fireEvent.click(await screen.findByRole("button", { name: "Include belt A anyway" }));
    expect(await screen.findByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "LIS2DW EBB36" }));
    await waitFor(() => expect(fake.belts.mock.calls.at(-1)?.[0]).toMatchObject({ chip: "lis2dw ebb36" }));
    expect(fake.belts.mock.calls.at(-1)?.[0]).toMatchObject({ includeExcluded: false });
  });

  it("the_chip_selector_changes_the_result", async () => {
    fake.belts.mockImplementation(async ({ chip }: { chip: string }) =>
      beltsComparison(chip, beltsResult({ health: chip === "adxl345" ? "Good" : "Excellent" })),
    );
    renderView();
    expect(await screen.findByText("Good (experimental)")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "LIS2DW EBB36" }));
    expect(await screen.findByText("Excellent (experimental)")).toBeTruthy();
    const top = screen.getByRole("region", { name: "Test result" });
    expect(within(top).getByText("Excellent (experimental)")).toBeTruthy();
    expect(within(top).queryByText("Good (experimental)")).toBeNull();
    expect(fake.belts.mock.calls.at(-1)?.[0]).toMatchObject({ chip: "lis2dw ebb36" });
  });

  it("asks_for_the_analysis_with_a_maximum_of_200_hz_and_has_no_analysis_maximum_field", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    expect(await screen.findByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    expect(fake.belts.mock.calls.at(-1)?.[0]).toMatchObject({ maxFreq: 200 });
    expect(screen.queryByLabelText(/Analysis maximum/)).toBeNull();
  });

  it("has_no_chart_scale_dialog", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    const overlay = await screen.findByRole("img", { name: "Belt overlay of adxl345" });
    expect(Number(overlay.getAttribute("data-ymax"))).toBeCloseTo(6.6);
    expect(screen.queryByRole("button", { name: "Set the chart scale" })).toBeNull();
  });

  it("a_one_belt_session_draws_that_belt_alone_from_its_spectrum", async () => {
    for (const [belt, label] of [
      ["a", "Belt A (axis 1,-1) of adxl345"],
      ["b", "Belt B (axis 1, 1) of adxl345"],
    ] as const) {
      fake.belts.mockResolvedValue(oneBelt(belt));
      const view = renderView();
      expect(await screen.findByRole("img", { name: label })).toBeTruthy();
      expect(screen.getAllByRole("img")).toHaveLength(1);
      view.unmount();
    }
  });
});

describe("the belt view of a CoreXZ session", () => {
  it("names the missing Z belt and draws the X belt under its own name", async () => {
    fake.belts.mockResolvedValue(oneBelt("a"));
    renderView(xzBeltsMeta());
    expect(await screen.findByText("Belt Z was not recorded.")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Belt X (axis 1,0,1) of adxl345" })).toBeTruthy();
  });
});

describe("the export report button", () => {
  it("is disabled while the comparison is pending", async () => {
    let resolveBelts: ((analysis: BeltsAnalysis) => void) | undefined;
    fake.belts.mockImplementation(() => new Promise((resolve) => (resolveBelts = resolve)));
    renderView();
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    resolveBelts?.(beltsComparison());
  });

  it("is enabled once the comparison is ready", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    renderView();
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("is absent when a belt is missing, excluded or failed, so there is no comparison", async () => {
    fake.belts.mockResolvedValue(oneBelt("a"));
    renderView();
    await screen.findByText("Belt B was not recorded.");
    expect(screen.queryByRole("button", { name: /Export report/ })).toBeNull();
  });

  it("choosing PDF exports data with the shown tab's chip and similarity", async () => {
    fake.belts.mockImplementation(async ({ chip }: { chip: string }) =>
      beltsComparison(chip, beltsResult({ similarity: 96.15 })),
    );
    renderView();
    const button = await screen.findByRole("button", { name: /Export report/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportBeltsReportMock).toHaveBeenCalledTimes(1));
    const [data] = exportBeltsReportMock.mock.calls[0];
    expect(data.chip).toBe("adxl345");
    expect(data.similarity).toBe("96.2%");
  });

  it("shows the rendering progress while exporting", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    let onProgress: ((text: string) => void) | undefined;
    let resolveExport: (() => void) | undefined;
    exportBeltsReportMock.mockImplementation((_data, _format, _exportedAt, progress) => {
      onProgress = progress;
      return new Promise<void>((resolve) => {
        resolveExport = resolve;
      });
    });
    renderView();
    const button = await screen.findByRole("button", { name: /Export report/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(onProgress).toBeDefined());
    act(() => onProgress?.("Rendering the charts\u2026"));
    await screen.findByRole("button", { name: /Rendering the charts\u2026/ });
    resolveExport?.();
  });

  it("shows a rejected export as a failure toast", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    exportBeltsReportMock.mockRejectedValue(new Error("boom"));
    renderView();
    const button = await screen.findByRole("button", { name: /Export report/ });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Export failed: boom"));
  });
});
