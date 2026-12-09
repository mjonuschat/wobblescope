import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createQueryClient } from "@/lib/api/queries";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { VibrationsAnalysis } from "@/lib/generated/VibrationsAnalysis";
import { twoAxisMeta } from "@/test/fixtures";
import { motorResult, vibrationsResult } from "@/test/vibrations";

import type { Header } from "../SessionResults";
import { VibrationsResults } from "./VibrationsResults";

const fake = vi.hoisted(() => ({
  analyze: vi.fn(),
  spectrogram: vi.fn(),
  belts: vi.fn(),
  vibrations: vi.fn(),
  forget: vi.fn(),
}));

vi.mock("@/analysis/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/analysis/client")>()),
  getAnalysisClient: () => fake,
}));
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({
    label,
    option,
    legendSwitches,
    zoom,
    zoomLink,
    group,
  }: {
    label: string;
    zoom?: boolean;
    zoomLink?: string;
    group?: string;
    option?: {
      legend?:
        | { data?: string[]; selected?: Record<string, boolean> }
        | { data?: string[]; selected?: Record<string, boolean> }[];
    };
    legendSwitches?: string[];
  }) => {
    const legends = option?.legend === undefined ? [] : Array.isArray(option.legend) ? option.legend : [option.legend];
    return (
      <>
        <div
          role="img"
          aria-label={label}
          data-zoom={zoom === true ? "true" : undefined}
          data-zoom-link={zoomLink}
          data-group={group}
        />
        {(legendSwitches ?? []).map((name, i) => {
          const names = legends[i]?.data ?? [];
          const checked = names.length > 0 && names.every((n) => legends[i]?.selected?.[n] !== false);
          return (
            <button
              key={name}
              type="button"
              role="switch"
              aria-checked={checked}
              aria-label={`Show all ${name.toLowerCase()}`}
            />
          );
        })}
      </>
    );
  },
}));

const exportVibrationsReportMock = vi.hoisted(() => vi.fn());
vi.mock("@/report/exportReport", () => ({ exportVibrationsReport: exportVibrationsReportMock }));

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

function vibrationsMeta(): SessionMeta {
  const meta = twoAxisMeta();
  meta.vibrations_run = {
    size: 100,
    z_height: 20,
    max_speed: 100,
    speed_increment: 20,
    accel: 3000,
    travel_speed: 120,
    min_speed: 20,
    kinematics: "corexy",
  };
  return meta;
}

const analysis = (over: Partial<VibrationsAnalysis> = {}): VibrationsAnalysis => ({
  per_chip: [
    { chip: "adxl345", decisions: [], excluded: null, result: vibrationsResult(), failure: null },
    { chip: "lis2dw ebb36", decisions: [], excluded: null, result: vibrationsResult(), failure: null },
  ],
  worst_case: vibrationsResult({ motor: null }),
  core_version: "0.0.0",
  ...over,
});

const header: Header = (_save, summary) => (
  <section aria-label="Test result">
    <h2>Result</h2>
    {summary}
  </section>
);

function renderView(meta = vibrationsMeta()) {
  const client = createQueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<VibrationsResults id="s1" meta={meta} header={header} />, { wrapper });
}

const panel = (name: string) => screen.queryByRole("region", { name });

beforeEach(() => {
  fake.vibrations.mockReset();
  window.localStorage.clear();
});

describe("the vibrations view", () => {
  it("has_a_tab_per_chip_and_all_chips_selected", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    expect(await screen.findByRole("tab", { name: "All chips" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "All chips" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tab", { name: "ADXL345" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "LIS2DW EBB36" })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Speed energy profile" })).toBeTruthy();
    expect(panel("Motor resonance profile")).toBeNull();
    expect(panel("Summary")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Test result" })).getByText("Recommended speed ranges"),
    ).toBeTruthy();
    expect(fake.vibrations).toHaveBeenCalledTimes(1);
  });

  it("shows_the_speed_energy_profile_above_the_angular_energy", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    const speed = await screen.findByRole("region", { name: "Speed energy profile" });
    const angular = screen.getByRole("region", { name: "Angular energy" });
    expect(speed.compareDocumentPosition(angular) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("has_no_angle_picker", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    const region = await screen.findByRole("region", { name: "Angular speed profiles" });
    expect(within(region).queryByRole("group", { name: "Angles" })).toBeNull();
    for (const name of ["Motor directions", "22.5°", "15°"]) {
      expect(within(region).queryByRole("button", { name })).toBeNull();
    }
  });

  it("has_a_switch_per_legend_row", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    const region = await screen.findByRole("region", { name: "Angular speed profiles" });
    for (const name of ["Show all major", "Show all 22.5°", "Show all 15°"]) {
      expect(within(region).getByRole("switch", { name })).toBeTruthy();
    }
  });

  it("the_panel_opens_on_the_runs_step", async () => {
    const checked = async (step: number | null) => {
      fake.vibrations.mockResolvedValue(analysis());
      const meta = vibrationsMeta();
      meta.vibrations_run!.angular_step = step;
      const { unmount } = renderView(meta);
      const region = await screen.findByRole("region", { name: "Angular speed profiles" });
      const state = {
        tier225: within(region).getByRole("switch", { name: "Show all 22.5°" }).getAttribute("aria-checked"),
        tier15: within(region).getByRole("switch", { name: "Show all 15°" }).getAttribute("aria-checked"),
      };
      unmount();
      return state;
    };
    expect(await checked(22.5)).toEqual({ tier225: "true", tier15: "false" });
    expect(await checked(15)).toEqual({ tier225: "false", tier15: "true" });
    expect(await checked(null)).toEqual({ tier225: "false", tier15: "false" });
  });

  it("shows_the_motor_panel_on_a_chip_tab", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    expect(await screen.findByRole("region", { name: "Motor resonance profile" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Speed energy profile" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Energy heatmap" })).toBeTruthy();
    expect(fake.vibrations).toHaveBeenCalledTimes(1);
  });

  it("shows_the_recommended_speed_ranges_in_the_result_card_and_the_angle_ranges_beside_their_plot", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("region", { name: "Speed energy profile" });
    const result = screen.getByRole("region", { name: "Test result" });
    expect(within(result).getByText("Recommended speed ranges")).toBeTruthy();
    expect(within(result).queryByText("Speeds to avoid")).toBeNull();
    expect(within(result).queryByText("Good angle ranges")).toBeNull();
    expect(
      within(screen.getByRole("region", { name: "Speed energy profile" })).queryByText("Recommended speed ranges"),
    ).toBeNull();
    expect(within(screen.getByRole("region", { name: "Angular energy" })).getByText("Good angle ranges")).toBeTruthy();
  });

  it("shows_the_resonance_and_damping_in_the_motor_card_and_not_in_the_chart", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    const motor = await screen.findByRole("region", { name: "Motor resonance profile" });
    expect(within(motor).getByText("Resonant frequency").parentElement?.textContent).toContain("30.0 Hz");
    expect(within(motor).getByText("Damping ratio").parentElement?.textContent).toContain("0.123");
    expect(within(motor).queryByText(/too high an acceleration/)).toBeNull();
    expect(within(screen.getByRole("region", { name: "Test result" })).queryByText("Motor resonance")).toBeNull();
  });

  it("warns_in_the_motor_card_about_low_frequency_vibrations", async () => {
    const data = analysis();
    data.per_chip[0].result = { ...data.per_chip[0].result!, motor: motorResult({ low_freq_warning: true }) };
    fake.vibrations.mockResolvedValue(data);
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    const motor = await screen.findByRole("region", { name: "Motor resonance profile" });
    expect(within(motor).getByText(/too high an acceleration/)).toBeTruthy();
  });

  it("warns_in_the_motor_card_when_a_stronger_vibration_lies_above_the_range", async () => {
    const data = analysis();
    data.per_chip[0].result = { ...data.per_chip[0].result!, motor: motorResult({ high_freq_warning: true }) };
    fake.vibrations.mockResolvedValue(data);
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    const motor = await screen.findByRole("region", { name: "Motor resonance profile" });
    expect(within(motor).getByText(/stronger vibration lies above the range/)).toBeTruthy();
    expect(within(motor).queryByText(/too high an acceleration/)).toBeNull();
  });

  it("zooms_the_two_speed_charts_together", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    const speed = within(await screen.findByRole("region", { name: "Speed energy profile" })).getByRole("img", {
      name: "Speed energy profile of all chips",
    });
    const angular = within(screen.getByRole("region", { name: "Angular speed profiles" })).getByRole("img", {
      name: "Angular speed profiles of all chips",
    });
    expect(speed.getAttribute("data-zoom")).toBe("true");
    expect(angular.getAttribute("data-zoom")).toBe("true");
    const link = speed.getAttribute("data-zoom-link");
    expect(link).toBeTruthy();
    expect(angular.getAttribute("data-zoom-link")).toBe(link);
    expect(speed.getAttribute("data-group")).toBeNull();
    expect(angular.getAttribute("data-group")).toBeNull();
  });

  it("does_not_zoom_the_other_charts", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("region", { name: "Speed energy profile" });
    for (const name of ["Angular energy", "Polar energy heatmap", "Energy heatmap"]) {
      const chart = within(screen.getByRole("region", { name })).getByRole("img");
      expect(chart.getAttribute("data-zoom")).not.toBe("true");
      expect(chart.getAttribute("data-zoom-link")).toBeNull();
    }
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    const motor = within(await screen.findByRole("region", { name: "Motor resonance profile" })).getByRole("img");
    expect(motor.getAttribute("data-zoom")).not.toBe("true");
    expect(motor.getAttribute("data-zoom-link")).toBeNull();
  });

  it("the_expanded_chart_zooms_but_is_not_linked", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    const region = await screen.findByRole("region", { name: "Speed energy profile" });
    fireEvent.click(within(region).getByRole("button", { name: /Expand the chart/ }));
    const dialog = await screen.findByRole("dialog");
    const chart = within(dialog).getByRole("img", { name: "Speed energy profile of all chips" });
    expect(chart.getAttribute("data-zoom")).toBe("true");
    expect(chart.getAttribute("data-zoom-link")).toBeNull();
  });

  it("offers_the_expand_button_the_other_session_charts_have_and_no_zoom_buttons", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("region", { name: "Speed energy profile" });
    for (const name of [
      "Angular energy",
      "Polar energy heatmap",
      "Speed energy profile",
      "Angular speed profiles",
      "Energy heatmap",
    ]) {
      expect(
        within(screen.getByRole("region", { name })).getByRole("button", { name: /Expand the chart/ }),
      ).toBeTruthy();
    }
    expect(screen.queryByRole("button", { name: /zoom/i })).toBeNull();
  });

  it("shows_why_a_chip_is_left_out_and_still_shows_its_charts", async () => {
    const data = analysis();
    data.per_chip[1] = { ...data.per_chip[1], excluded: "degraded capture health" };
    fake.vibrations.mockResolvedValue(data);
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "LIS2DW EBB36" }));
    expect(await screen.findByText(/The capture looks unreliable/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Speed energy profile" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Include excluded chips anyway" }));
    expect(await screen.findByRole("tab", { name: "All chips" })).toBeTruthy();
    expect(fake.vibrations).toHaveBeenLastCalledWith(
      expect.objectContaining({ includeExcluded: true }),
      expect.anything(),
    );
  });

  it("shows_a_chip_failure_and_that_it_is_not_in_all_chips", async () => {
    const data = analysis();
    data.per_chip[0] = {
      chip: "adxl345",
      decisions: [],
      excluded: "left out of All chips: no samples",
      result: null,
      failure: "no samples",
    };
    fake.vibrations.mockResolvedValue(data);
    renderView();
    fireEvent.click(await screen.findByRole("tab", { name: "ADXL345" }));
    expect(await screen.findByText(/no samples/)).toBeTruthy();
    expect(screen.getByText(/not included in All chips/)).toBeTruthy();
    expect(screen.queryByText(/left out of All chips/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Include excluded chips anyway/ })).toBeNull();
    expect(panel("Speed energy profile")).toBeNull();
  });

  it("shows_an_empty_state_when_no_chip_qualifies_for_all_chips", async () => {
    fake.vibrations.mockResolvedValue(analysis({ worst_case: null }));
    renderView();
    expect(await screen.findByText("No chip qualifies for All chips.")).toBeTruthy();
    expect(panel("Speed energy profile")).toBeNull();
  });

  it("shows_progress_for_an_incomplete_session_and_does_not_analyse", () => {
    const meta = vibrationsMeta();
    meta.outcome = { Failed: { reason: "stopped by the user" } };
    meta.segments = [
      {
        ...meta.segments[0],
        steps: Array.from({ length: 5 }, (_, i) => ({ speed: 20 + 20 * i, window: { start: 0, end: 1 } })),
      },
      { ...meta.segments[1], steps: [{ speed: 20, window: { start: 0, end: 1 } }] },
    ] as SessionMeta["segments"];
    renderView(meta);
    expect(screen.getByText("Angle 2 of 2, speed 1 of 5")).toBeTruthy();
    expect(screen.getByText(/stopped by the user/)).toBeTruthy();
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(fake.vibrations).not.toHaveBeenCalled();
  });

  it("shows_progress_and_the_reason_of_an_incomplete_outcome_and_does_not_analyse", () => {
    const meta = vibrationsMeta();
    meta.outcome = { Incomplete: { reason: "the printer lost power" } };
    meta.segments = [
      {
        ...meta.segments[0],
        steps: Array.from({ length: 5 }, (_, i) => ({ speed: 20 + 20 * i, window: { start: 0, end: 1 } })),
      },
    ] as SessionMeta["segments"];
    renderView(meta);
    expect(screen.getByText("Angle 1 of 2 finished, no step of angle 2 finished")).toBeTruthy();
    expect(screen.getByText("Reason: the printer lost power")).toBeTruthy();
    expect(screen.queryAllByRole("img")).toHaveLength(0);
    expect(screen.queryByRole("tab")).toBeNull();
    expect(fake.vibrations).not.toHaveBeenCalled();
  });

  it("opens_on_a_1000_hz_range_and_asks_for_the_profile_up_to_it", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    expect(fake.vibrations).toHaveBeenCalledWith(expect.objectContaining({ maxFreq: 1000 }), expect.anything());
    expect(within(screen.getByRole("combobox", { name: "Frequency range" })).getByText("1000 Hz")).toBeTruthy();
  });

  it("warns_under_the_picker_when_most_of_the_energy_lies_above_the_range", async () => {
    const result = { ...vibrationsResult(), above_range_share: 0.71 };
    fake.vibrations.mockResolvedValue({ ...analysis(), worst_case: result });
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    expect(screen.getByText(/71% of the vibration energy lies above 1000 Hz/)).toBeTruthy();
  });

  it("has_no_range_warning_when_most_of_the_energy_is_inside_it", async () => {
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    expect(screen.queryByText(/of the vibration energy lies above/)).toBeNull();
  });

  it("asks_again_for_a_new_range_and_keeps_the_picker_while_it_works", async () => {
    fake.vibrations.mockResolvedValueOnce(analysis());
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    fake.vibrations.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(screen.getByRole("combobox", { name: "Frequency range" }));
    fireEvent.keyDown(await screen.findByRole("option", { name: "400 Hz" }), { key: "Enter" });
    await screen.findByText("Profiling the vibrations…");
    expect(fake.vibrations).toHaveBeenLastCalledWith(expect.objectContaining({ maxFreq: 400 }), expect.anything());
    expect(within(screen.getByRole("combobox", { name: "Frequency range" })).getByText("400 Hz")).toBeTruthy();
  });

  it("has_no_picker_for_a_run_that_did_not_finish", async () => {
    const meta = vibrationsMeta();
    meta.outcome = { Failed: { reason: "emergency stop" } };
    renderView(meta);
    await screen.findByText(/did not finish/);
    expect(screen.queryByRole("combobox", { name: "Frequency range" })).toBeNull();
  });
});

describe("the vibrations export button", () => {
  beforeEach(() => {
    exportVibrationsReportMock.mockReset();
    toast.error.mockReset();
  });

  it("is_disabled_while_the_analysis_is_pending", () => {
    fake.vibrations.mockReturnValue(new Promise(() => {}));
    renderView();
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("is_absent_when_the_run_did_not_finish", () => {
    const meta = vibrationsMeta();
    meta.outcome = { Failed: { reason: "emergency stop" } };
    renderView(meta);
    expect(screen.queryByRole("button", { name: /Export report/ })).toBeNull();
  });

  it("exports_the_shown_tabs_data_as_pdf", async () => {
    exportVibrationsReportMock.mockResolvedValue(undefined);
    const data = analysis();
    data.per_chip[0].result = vibrationsResult({ good_speeds: [{ start: 0, end: 2, energy: 5 }] });
    fake.vibrations.mockResolvedValue(data);
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });

    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportVibrationsReportMock).toHaveBeenCalledTimes(1));
    let [report, format] = exportVibrationsReportMock.mock.calls[0];
    expect(format).toBe("pdf");
    expect(report.chip).toBe("All chips: adxl345 and lis2dw ebb36");
    expect(report.speedRanges).toEqual([{ number: 1, text: "60.0 to 80.0 mm/s" }]);

    fireEvent.click(screen.getByRole("tab", { name: "ADXL345" }));
    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportVibrationsReportMock).toHaveBeenCalledTimes(2));
    [report, format] = exportVibrationsReportMock.mock.calls[1];
    expect(format).toBe("pdf");
    expect(report.chip).toBe("adxl345");
    expect(report.speedRanges).toEqual([{ number: 1, text: "20.0 to 40.0 mm/s" }]);
  });

  it("exports_only_the_included_chips_for_the_all_chips_tab", async () => {
    exportVibrationsReportMock.mockResolvedValue(undefined);
    const data = analysis();
    data.per_chip[1].result = null;
    fake.vibrations.mockResolvedValue(data);
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });

    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportVibrationsReportMock).toHaveBeenCalledTimes(1));
    const [report] = exportVibrationsReportMock.mock.calls[0];
    expect(report.chip).toBe("adxl345");
  });

  it("shows_the_rendering_progress_in_the_button_while_exporting", async () => {
    let onProgress: ((text: string) => void) | undefined;
    let resolveExport: (() => void) | undefined;
    exportVibrationsReportMock.mockImplementation(
      (_data: unknown, _format: unknown, _exportedAt: unknown, progress: (text: string) => void) =>
        new Promise<void>((resolve) => {
          onProgress = progress;
          resolveExport = resolve;
        }),
    );
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(onProgress).toBeDefined());

    act(() => onProgress?.("Rendering the charts…"));
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Rendering the charts…/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    resolveExport?.();
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
  });

  it("shows_the_export_failure_as_a_toast", async () => {
    exportVibrationsReportMock.mockRejectedValue(new Error("boom"));
    fake.vibrations.mockResolvedValue(analysis());
    renderView();
    await screen.findByRole("tab", { name: "ADXL345" });
    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Export failed: boom"));
  });
});
