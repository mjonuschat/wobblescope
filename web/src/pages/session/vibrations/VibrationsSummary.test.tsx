import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { motorResult, vibrationsResult } from "@/test/vibrations";

import { GoodAngleRanges, GoodSpeedRanges, VibrationsSummary } from "./VibrationsSummary";

describe("the vibrations summary", () => {
  it("shows_the_recommended_speed_ranges_across_the_whole_card", () => {
    render(<VibrationsSummary result={vibrationsResult()} />);
    const heading = screen.getByText("Recommended speed ranges");
    expect(screen.queryByText("Good speed ranges")).toBeNull();
    // Not in a column of a grid, so the table takes the card's full width.
    const section = heading.closest("section") as HTMLElement;
    expect(section.parentElement?.className ?? "").not.toContain("grid-cols");
    expect(section.className).not.toContain("md:");
  });

  it("says_up_to_which_speed_the_analysis_goes_when_it_stops_early", () => {
    render(<VibrationsSummary result={vibrationsResult({ analysed_up_to: 146 })} />);
    expect(screen.getByText("Analysed up to 146 mm/s")).toBeTruthy();
    expect(screen.getByText(/too little constant-speed motion/i)).toBeTruthy();
  });

  it("says_nothing_about_where_the_analysis_stops_when_it_covers_every_speed", () => {
    render(<VibrationsSummary result={vibrationsResult({ analysed_up_to: null })} />);
    expect(screen.queryByText(/Analysed up to/)).toBeNull();
  });

  it("no_longer_lists_the_speeds_to_avoid_as_the_heatmap_labels_them", () => {
    render(<VibrationsSummary result={vibrationsResult()} />);
    expect(screen.queryByText("Speeds to avoid")).toBeNull();
    expect(screen.queryByText(/avoid setting a speed/i)).toBeNull();
  });

  it("titles_the_value_column_of_both_range_tables_the_same_way", () => {
    render(
      <>
        <GoodSpeedRanges result={vibrationsResult()} />
        <GoodAngleRanges result={vibrationsResult()} />
      </>,
    );
    expect(screen.getAllByText("Avg. vibration (% of max)")).toHaveLength(2);
    expect(screen.queryByText(/Energy \(% of max\)/)).toBeNull();
  });

  it("leaves_the_angle_ranges_to_their_plot_and_the_motor_figures_to_theirs", () => {
    render(<VibrationsSummary result={vibrationsResult({ motor: motorResult({ low_freq_warning: true }) })} />);
    expect(screen.queryByText("Good angle ranges")).toBeNull();
    expect(screen.queryByText("Symmetry")).toBeNull();
    expect(screen.queryByText("Motor resonance")).toBeNull();
    expect(screen.queryByText(/resonance is low/i)).toBeNull();
  });

  it("lists_the_recommended_speed_ranges_as_a_table_of_green_badges", () => {
    render(<GoodSpeedRanges result={vibrationsResult()} />);
    const speeds = screen.getByText("Recommended speed ranges").closest("section") as HTMLElement;
    expect(within(speeds).getByText("Range (mm/s)")).toBeTruthy();
    const row = within(speeds).getAllByRole("row")[1];
    expect(row.textContent).toContain("60 to 80");
    expect(row.textContent).toContain("12.5");
    expect((row.querySelector("span") as HTMLElement).style.backgroundColor).not.toBe("cyan");
  });

  it("prints_a_range_up_to_the_last_sample_of_the_zone", () => {
    render(<GoodSpeedRanges result={vibrationsResult({ good_speeds: [{ start: 0, end: 2, energy: 5 }] })} />);
    const speeds = screen.getByText("Recommended speed ranges").closest("section") as HTMLElement;
    const row = within(speeds).getAllByRole("row")[1];
    expect(row.textContent).toContain("20 to 40");
  });

  it("lists_the_good_angle_ranges_as_a_table", () => {
    render(<GoodAngleRanges result={vibrationsResult()} />);
    const angles = screen.getByText("Good angle ranges").closest("section") as HTMLElement;
    expect(within(angles).getByText("Range (degrees)")).toBeTruthy();
    const row = within(angles).getAllByRole("row")[1];
    expect(row.textContent).toContain("45 to 135");
    expect(row.textContent).toContain("20.0");
  });

  it("shows_a_good_angle_range_that_wraps_across_zero_degrees_as_one_range", () => {
    render(<GoodAngleRanges result={vibrationsResult({ good_angles: [{ start: 7, end: 2, energy: 20 }] })} />);
    const angles = screen.getByText("Good angle ranges").closest("section") as HTMLElement;
    const row = within(angles).getAllByRole("row")[1];
    expect(row.textContent).toContain("315 to 45");
  });

  it("says_so_when_there_are_no_good_ranges", () => {
    render(
      <>
        <GoodSpeedRanges result={vibrationsResult({ good_speeds: [] })} />
        <GoodAngleRanges result={vibrationsResult({ good_angles: [] })} />
      </>,
    );
    expect(screen.getByText("No recommended speed ranges were found.")).toBeTruthy();
    expect(screen.getByText("No good angle ranges were found.")).toBeTruthy();
  });

  describe("sorting the ranges", () => {
    const zones = [
      { start: 10, end: 20, energy: 30 },
      { start: 30, end: 40, energy: 10 },
      { start: 50, end: 60, energy: 20 },
    ];
    const numbers = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.querySelector("span")?.textContent);
    const energies = () =>
      screen
        .getAllByRole("row")
        .slice(1)
        .map((row) => row.lastElementChild?.textContent);
    const headerFor = (button: HTMLElement) => button.closest("th") as HTMLElement;
    const caret = (header: HTMLElement, direction: "up" | "down") =>
      within(header).getByTestId(`sort-caret-${direction}`);

    it("lists_the_speed_ranges_in_position_order_at_first", () => {
      render(<GoodSpeedRanges result={vibrationsResult({ good_speeds: zones })} />);
      expect(numbers()).toEqual(["1", "2", "3"]);
      const range = headerFor(screen.getByRole("button", { name: "Range (mm/s)" }));
      const vibration = headerFor(screen.getByRole("button", { name: "Avg. vibration (% of max)" }));
      expect(range.getAttribute("aria-sort")).toBe("ascending");
      expect(vibration.getAttribute("aria-sort")).toBe("none");
    });

    it("sorts_the_speed_ranges_quietest_first_then_reverses", () => {
      render(<GoodSpeedRanges result={vibrationsResult({ good_speeds: zones })} />);
      const vibrationButton = screen.getByRole("button", { name: "Avg. vibration (% of max)" });
      fireEvent.click(vibrationButton);
      expect(energies()).toEqual(["10.0", "20.0", "30.0"]);
      expect(numbers()).toEqual(["2", "3", "1"]);
      const vibration = headerFor(vibrationButton);
      const range = headerFor(screen.getByRole("button", { name: "Range (mm/s)" }));
      expect(vibration.getAttribute("aria-sort")).toBe("ascending");
      expect(range.getAttribute("aria-sort")).toBe("none");
      expect(caret(vibration, "up").getAttribute("data-active")).toBe("true");
      expect(caret(vibration, "down").getAttribute("data-active")).toBe("false");
      fireEvent.click(vibrationButton);
      expect(energies()).toEqual(["30.0", "20.0", "10.0"]);
      expect(numbers()).toEqual(["1", "3", "2"]);
      expect(vibration.getAttribute("aria-sort")).toBe("descending");
      expect(caret(vibration, "up").getAttribute("data-active")).toBe("false");
      expect(caret(vibration, "down").getAttribute("data-active")).toBe("true");
    });

    it("sorts_the_speed_ranges_by_range_again_after_vibration", () => {
      render(<GoodSpeedRanges result={vibrationsResult({ good_speeds: zones })} />);
      fireEvent.click(screen.getByRole("button", { name: "Avg. vibration (% of max)" }));
      const rangeButton = screen.getByRole("button", { name: "Range (mm/s)" });
      fireEvent.click(rangeButton);
      expect(numbers()).toEqual(["1", "2", "3"]);
      expect(headerFor(rangeButton).getAttribute("aria-sort")).toBe("ascending");
      fireEvent.click(rangeButton);
      expect(numbers()).toEqual(["3", "2", "1"]);
      expect(headerFor(rangeButton).getAttribute("aria-sort")).toBe("descending");
    });

    it("keeps_each_angle_range_number_under_every_sort", () => {
      render(<GoodAngleRanges result={vibrationsResult({ good_angles: zones })} />);
      expect(numbers()).toEqual(["1", "2", "3"]);
      const vibrationButton = screen.getByRole("button", { name: "Avg. vibration (% of max)" });
      const rangeButton = screen.getByRole("button", { name: "Range (degrees)" });
      fireEvent.click(vibrationButton);
      expect(numbers()).toEqual(["2", "3", "1"]);
      fireEvent.click(vibrationButton);
      expect(numbers()).toEqual(["1", "3", "2"]);
      fireEvent.click(rangeButton);
      expect(numbers()).toEqual(["1", "2", "3"]);
      fireEvent.click(rangeButton);
      expect(numbers()).toEqual(["3", "2", "1"]);
    });

    it("breaks_a_tie_in_vibration_by_position", () => {
      const tied = [
        { start: 10, end: 20, energy: 5 },
        { start: 30, end: 40, energy: 5 },
      ];
      render(<GoodSpeedRanges result={vibrationsResult({ good_speeds: tied })} />);
      fireEvent.click(screen.getByRole("button", { name: "Avg. vibration (% of max)" }));
      expect(numbers()).toEqual(["1", "2"]);
    });

    it("offers_no_sorting_for_one_range_or_none", () => {
      render(
        <>
          <GoodSpeedRanges result={vibrationsResult({ good_speeds: [zones[0]] })} />
          <GoodAngleRanges result={vibrationsResult({ good_angles: [] })} />
        </>,
      );
      expect(screen.queryByRole("button")).toBeNull();
    });
  });
});
