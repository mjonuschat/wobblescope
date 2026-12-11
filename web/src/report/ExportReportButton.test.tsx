import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { analysis, beltsComparison, recommendation, twoAxisMeta } from "@/test/fixtures";
import { calibrationMeta } from "@/test/calibration";
import { fakeSnippet } from "@/test/selection";
import type { Analysis } from "@/lib/generated/Analysis";
import type { AxesMapChip } from "@/lib/generated/AxesMapChip";
import type { AxesMapResult } from "@/lib/generated/AxesMapResult";
import type { AxisMatch } from "@/lib/generated/AxisMatch";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { ChipMeta } from "@/lib/generated/ChipMeta";
import type { AxesMapReportInput } from "./axesMapData";
import type { BeltsReportInput } from "./beltsData";
import type { ReportInput } from "./reportData";

const toast = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const exportReportMock = vi.hoisted(() => vi.fn());
const exportBeltsReportMock = vi.hoisted(() => vi.fn());
const exportAxesMapReportMock = vi.hoisted(() => vi.fn());
vi.mock("@/report/exportReport", () => ({
  exportReport: exportReportMock,
  exportBeltsReport: exportBeltsReportMock,
  exportAxesMapReport: exportAxesMapReportMock,
}));

import { ExportAxesMapReportButton, ExportBeltsReportButton, ExportReportButton } from "./ExportReportButton";

const meta = twoAxisMeta();
const source = { sessionId: meta.id, meta };

function axisSelectionOf(axis: "X" | "Y", chip: string | null, rec = recommendation()): AxisSelection {
  return {
    axis,
    chip,
    pick: { name: rec.best.name, freq: rec.best.freq },
    contributors: [],
    snippet: fakeSnippet(rec, axis),
    unavailable: null,
  };
}

function inputOf(): Omit<ReportInput, "exportedAt"> {
  const a: Analysis = analysis();
  return {
    meta,
    axes: [
      { axis: "X", analysis: a },
      { axis: "Y", analysis: a },
    ],
    selection: {
      profile: "balanced",
      choice: "combined",
      best_y: null,
      axes: [axisSelectionOf("X", null), axisSelectionOf("Y", null)],
    },
    saved: null,
  };
}

beforeEach(() => {
  toast.error.mockReset();
  toast.success.mockReset();
  exportReportMock.mockReset();
  exportBeltsReportMock.mockReset();
  exportAxesMapReportMock.mockReset();
});

async function openMenu() {
  fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
}

describe("ExportReportButton", () => {
  it("is disabled when the input is not ready", () => {
    render(<ExportReportButton input={null} source={source} />);
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("offers PNG image and PDF document, and exports a PDF", async () => {
    exportReportMock.mockResolvedValue(undefined);
    render(<ExportReportButton input={inputOf()} source={source} />);
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "PNG image" })).toBeTruthy();
    const pdfItem = screen.getByRole("menuitem", { name: "PDF document" });
    fireEvent.click(pdfItem);
    await waitFor(() => expect(exportReportMock).toHaveBeenCalledTimes(1));
    const [data, format, , calledSource] = exportReportMock.mock.calls[0];
    expect(data.title).toBe(meta.id);
    expect(format).toBe("pdf");
    expect(calledSource).toBe(source);
  });

  it("shows the export failure as a toast", async () => {
    exportReportMock.mockRejectedValue(new Error("boom"));
    render(<ExportReportButton input={inputOf()} source={source} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Export failed: boom"));
  });

  it("disables the button while an export runs, so a second click does nothing", async () => {
    let resolveExport: (() => void) | undefined;
    exportReportMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveExport = resolve;
        }),
    );
    render(<ExportReportButton input={inputOf()} source={source} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });
    resolveExport?.();
    await waitFor(() => expect(exportReportMock).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: /Export report/ }));
    expect(exportReportMock).toHaveBeenCalledTimes(1);
  });

  it("shows the spectrogram progress in the button label while exporting, then resets it", async () => {
    let onProgress: ((text: string) => void) | undefined;
    let resolveExport: (() => void) | undefined;
    exportReportMock.mockImplementation((_data, _format, _exportedAt, _source, progress) => {
      onProgress = progress;
      return new Promise<void>((resolve) => {
        resolveExport = resolve;
      });
    });
    render(<ExportReportButton input={inputOf()} source={source} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(onProgress).toBeDefined());

    act(() => onProgress?.("Computing spectrogram X…"));
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Computing spectrogram X…/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    resolveExport?.();
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
  });
});

function beltsInputOf(): Omit<BeltsReportInput, "exportedAt"> {
  return { meta: twoAxisMeta("belts1"), analysis: beltsComparison() };
}

describe("ExportBeltsReportButton", () => {
  it("is disabled when the input is not ready", () => {
    render(<ExportBeltsReportButton input={null} />);
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("exports a PDF built from the input's chip and similarity", async () => {
    exportBeltsReportMock.mockResolvedValue(undefined);
    render(<ExportBeltsReportButton input={beltsInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportBeltsReportMock).toHaveBeenCalledTimes(1));
    const [data, format] = exportBeltsReportMock.mock.calls[0];
    expect(data.chip).toBe("adxl345");
    expect(data.similarity).toBe("87.7%");
    expect(format).toBe("pdf");
  });

  it("shows the rendering progress in the button label while exporting", async () => {
    let onProgress: ((text: string) => void) | undefined;
    let resolveExport: (() => void) | undefined;
    exportBeltsReportMock.mockImplementation((_data, _format, _exportedAt, progress) => {
      onProgress = progress;
      return new Promise<void>((resolve) => {
        resolveExport = resolve;
      });
    });
    render(<ExportBeltsReportButton input={beltsInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(onProgress).toBeDefined());

    act(() => onProgress?.("Rendering the charts\u2026"));
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Rendering the charts\u2026/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    resolveExport?.();
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
  });

  it("shows the export failure as a toast", async () => {
    exportBeltsReportMock.mockRejectedValue(new Error("boom"));
    render(<ExportBeltsReportButton input={beltsInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Export failed: boom"));
  });
});

function axesMapAxisOf(over: Partial<AxisMatch> = {}): AxisMatch {
  return {
    state: "measured",
    chip_axis: "X",
    negative: false,
    confidence: 1,
    tilt_deg: 1.7,
    peaks: [80, 2, 1],
    peak_velocity: 80,
    peak_time_s: 0.2,
    ...over,
  };
}

function axesMapResultOf(over: Partial<AxesMapResult> = {}): AxesMapResult {
  return {
    chip: "adxl345",
    state: "complete",
    map: "x, -z, y",
    configured_map: null,
    axes: [
      axesMapAxisOf({ chip_axis: "X" }),
      axesMapAxisOf({ chip_axis: "Z", negative: true }),
      axesMapAxisOf({ chip_axis: "Y" }),
    ],
    euler_deg: [90, 0, 0],
    rotation: [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    gravity: 9.812,
    noise: 120,
    noise_verdict: "Fine",
    quality: { status: "Ok", messages: [] },
    config_check: "does_not_match",
    curves: [0, 1, 2].map(() => ({
      t: [0, 0.1],
      velocity: [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
    })) as AxesMapResult["curves"],
    core_version: "0.1.0",
    ...over,
  };
}

function axesMapChipMeta(name: string): ChipMeta {
  return {
    name,
    chip_type: "adxl345",
    nominal_rate_hz: 3200,
    observed_rate_hz: 3200,
    axes_map: null,
    mounting: "toolhead",
    health: "Ok",
    health_notes: [],
  };
}

function axesMapInputOf(): Omit<AxesMapReportInput, "exportedAt"> {
  const outcome: Extract<AxesMapChip, { state: "Analysed" }> = {
    state: "Analysed",
    chip: "adxl345",
    health: "Ok",
    health_notes: [],
    result: axesMapResultOf(),
  };
  return { meta: calibrationMeta("axesmap1"), chip: axesMapChipMeta("adxl345"), outcome };
}

describe("ExportAxesMapReportButton", () => {
  it("is disabled when the input is not ready", () => {
    render(<ExportAxesMapReportButton input={null} />);
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("exports a PDF built from the input's title and detected map", async () => {
    exportAxesMapReportMock.mockResolvedValue(undefined);
    render(<ExportAxesMapReportButton input={axesMapInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportAxesMapReportMock).toHaveBeenCalledTimes(1));
    const [data, format] = exportAxesMapReportMock.mock.calls[0];
    expect(data.title).toBe("axesmap1");
    expect(data.detected).toBe("x, -z, y");
    expect(format).toBe("pdf");
  });

  it("shows the rendering progress in the button label while exporting", async () => {
    let onProgress: ((text: string) => void) | undefined;
    let resolveExport: (() => void) | undefined;
    exportAxesMapReportMock.mockImplementation((_data, _format, _exportedAt, progress) => {
      onProgress = progress;
      return new Promise<void>((resolve) => {
        resolveExport = resolve;
      });
    });
    render(<ExportAxesMapReportButton input={axesMapInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(onProgress).toBeDefined());

    act(() => onProgress?.("Rendering the charts\u2026"));
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Rendering the charts\u2026/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    resolveExport?.();
    await waitFor(() => {
      const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
      expect(button.disabled).toBe(false);
    });
  });

  it("shows the export failure as a toast", async () => {
    exportAxesMapReportMock.mockRejectedValue(new Error("boom"));
    render(<ExportAxesMapReportButton input={axesMapInputOf()} />);
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Export failed: boom"));
  });
});
