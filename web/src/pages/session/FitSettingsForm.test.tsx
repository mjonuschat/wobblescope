import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { FitSettingsForm } from "./FitSettingsForm";
import { defaultFitParams } from "./fit";

const field = (label: RegExp) => screen.getByLabelText(label);

describe("FitSettingsForm", () => {
  it("applies Klipper\u2019s defaults, with the damping ratio left to the estimate, when nothing is changed", () => {
    const onApply = vi.fn();
    render(<FitSettingsForm onApply={onApply} />);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith({
      scv: 5,
      damping_ratio: null,
      max_smoothing: null,
      max_vibrations: null,
      test_damping_ratios: null,
      max_freq: null,
      max_shaper_freq: null,
      shapers: null,
      sweep_rate: null,
    });
  });

  it("applies a smoothing limit, and Reset applies the defaults again", () => {
    const onApply = vi.fn();
    render(<FitSettingsForm onApply={onApply} />);
    fireEvent.change(field(/Maximum corner rounding/), { target: { value: "0.2" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ max_smoothing: 0.2 }));
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ scv: 5, max_smoothing: null }));
    expect((field(/Maximum corner rounding/) as HTMLInputElement).value).toBe("");
  });

  it("starts from the printer's recorded corner velocity, names its damping ratio without using it, and Reset goes back", () => {
    const onApply = vi.fn();
    const baseline = {
      params: { ...defaultFitParams, scv: 8 },
      recorded: { scv: true, damping: 0.12 },
    };
    render(<FitSettingsForm baseline={baseline} onApply={onApply} />);
    expect((field(/Square corner velocity/) as HTMLInputElement).value).toBe("8");
    expect((field(/Damping ratio/) as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/The printer's input shaper uses 0\.12\. Empty estimates it from the data\./)).toBeTruthy();
    expect(screen.getByText(/From the printer when it was tested\./)).toBeTruthy();
    fireEvent.change(field(/Square corner velocity/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect((field(/Square corner velocity/) as HTMLInputElement).value).toBe("8");
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ scv: 8, damping_ratio: null }));
  });

  it("leaves the damping ratio empty when the printer set none, and applies null, which estimates it from the data", () => {
    const onApply = vi.fn();
    render(<FitSettingsForm onApply={onApply} />);
    expect((field(/Damping ratio/) as HTMLInputElement).value).toBe("");
    expect(screen.getByText(/Empty estimates it from the data\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ damping_ratio: null }));
    fireEvent.change(field(/Damping ratio/), { target: { value: "0.05" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenLastCalledWith(expect.objectContaining({ damping_ratio: 0.05 }));
  });

  it("says Klipper's default is used when nothing was recorded", () => {
    render(<FitSettingsForm onApply={vi.fn()} />);
    expect(screen.getByText(/Not recorded for this session\./)).toBeTruthy();
  });

  it("lets a parent handle Reset", () => {
    const onApply = vi.fn();
    const onReset = vi.fn();
    render(<FitSettingsForm onApply={onApply} onReset={onReset} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(onReset).toHaveBeenCalledOnce();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("says an empty or zero corner rounding means no limit", async () => {
    render(<FitSettingsForm onApply={vi.fn()} />);
    fireEvent.focus(screen.getByRole("button", { name: "About maximum corner rounding" }));
    expect((await screen.findAllByText(/Empty or 0 means no limit\./)).length).toBeGreaterThan(0);
  });

  it("takes the vibration limit as a percentage", () => {
    const onApply = vi.fn();
    render(<FitSettingsForm onApply={onApply} />);
    fireEvent.change(field(/Acceptable vibration/), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ max_vibrations: 0.05 }));
  });
});
