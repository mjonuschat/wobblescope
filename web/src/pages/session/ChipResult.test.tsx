import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { analysis } from "@/test/fixtures";

import { ChipResult } from "./ChipResult";

const options = vi.hoisted(() => [] as unknown[]);
const switches = vi.hoisted(() => [] as unknown[][]);
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ option, legendSwitches }: { option: unknown; legendSwitches: unknown[] }) => {
    options.push(option);
    switches.push(legendSwitches);
    return null;
  },
}));

const props = (chip: ReturnType<typeof analysis>["per_chip"][number]) => ({
  chip,
  switcher: null,
  snippets: null,
  maxFreq: 200,
  decisions: [],
});

describe("ChipResult", () => {
  it("gives the chart the same option when it renders again with the same data, so legend choices stay", () => {
    options.length = 0;
    const chip = analysis().per_chip[0];
    const chipProps = props(chip);
    const { rerender } = render(<ChipResult {...chipProps} />);
    rerender(<ChipResult {...chipProps} />);
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(new Set(options).size).toBe(1);
  });

  it("passes one switch per legend row, showing the applied row for a single dataset", () => {
    options.length = 0;
    switches.length = 0;
    render(<ChipResult {...props(analysis().per_chip[0])} />);
    const legends = (options.at(-1) as { legend: unknown[] }).legend;
    expect(switches.at(-1)).toEqual(["Axes", "Shapers", "Applied"]);
    expect(switches.at(-1)).toHaveLength(legends.length);
  });

  it("omits the applied switch when the chip has two datasets", () => {
    const one = analysis().per_chip[0];
    const chip = {
      ...one,
      datasets: [one.datasets[0], [1, one.datasets[0][1]] as (typeof one.datasets)[number]],
    };
    options.length = 0;
    switches.length = 0;
    render(<ChipResult {...props(chip)} />);
    const legends = (options.at(-1) as { legend: unknown[] }).legend;
    expect(switches.at(-1)).toEqual(["Axes", "Shapers"]);
    expect(switches.at(-1)).toHaveLength(legends.length);
  });
});
