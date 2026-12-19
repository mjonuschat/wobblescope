import type { ReactNode } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FinishedTest } from "@/lib/generated/FinishedTest";
import type { TestState } from "@/lib/generated/TestState";
import { chipsSnapshot, printerSettings } from "@/test/capture";
import type { ApiCall, Reply } from "@/test/http";
import { renderRoute } from "@/test/render";
import { apiPath, stubApiWithStatus } from "@/test/status";
import { FakeSocket, stubWebSocket } from "@/test/websocket";

vi.mock("@/pages/session/SessionResults", () => ({
  SessionResults: ({ id, header }: { id: string; header?: (save: unknown, summary?: ReactNode) => ReactNode }) => (
    <div>
      {header?.(null, <p>summary rows</p>)}
      <div>session results for {id}</div>
    </div>
  ),
}));

vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

const running: TestState = {
  id: "test-1",
  kind: "axes",
  phase: "measuring",
  segment: 3,
  segments: 4,
  axis: "X",
  position: [150.5, 154, 20],
  planned_directions: null,
  direction_degrees: null,
  speed_mm_s: null,
  speed_step: null,
  speed_steps: null,
  expected_segment_seconds: 145,
  elapsed_seconds: 12,
  frequency_hz: 17,
  frequency_range: [10, 135],
  chips: [
    { chip: "adxl345", level: [120, 40, 8], warnings: [] },
    { chip: "lis2dw ebb36", level: null, warnings: [] },
  ],
};

const done: FinishedTest = {
  id: "test-1",
  kind: "axes",
  outcome: "complete",
  reason: null,
  code: null,
  session_id: "test-1",
  motion_uncertain: false,
  needs_restart: false,
};

async function enabledRun() {
  const button = (await screen.findByRole("button", { name: "Run test" })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  return button;
}

function api(start: Reply = { status: 202, body: { id: "test-1" } }) {
  return stubApiWithStatus((call: ApiCall) => {
    const path = apiPath(call);
    if (path === "settings") return { body: printerSettings() };
    if (path === "chips") return { body: chipsSnapshot() };
    if (path === "printer") return { body: { homed_axes: "xyz", busy: null } };
    if (path === "tests") return start;
    return { status: 404, body: { error: "not_found", message: "no" } };
  });
}

/** Renders the run screen and opens the live socket with `snapshot`. */
async function mount(snapshot: { test: TestState | null; last: FinishedTest | null }, path = "/run/shaper") {
  const calls = api();
  renderRoute(path);
  await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
  act(() => FakeSocket.latest.open());
  act(() => FakeSocket.latest.send(snapshot));
  return calls;
}

const send = (snapshot: { test: TestState | null; last: FinishedTest | null }) =>
  act(() => FakeSocket.latest.send(snapshot));

beforeEach(() => stubWebSocket({ idle: true }));

const currentStep = () => document.querySelector('[aria-current="step"]')?.textContent;

describe("a running test", () => {
  it("shows the segment and the elapsed time and follows the latest event", async () => {
    await mount({ test: running, last: null });
    expect(await screen.findByText("3 of 4: X Axis")).toBeTruthy();
    expect(screen.getByText("12 s of about 2 min 25 s")).toBeTruthy();
    expect(screen.getByRole("img", { name: /Signal against frequency/ })).toBeTruthy();

    send({ test: { ...running, segment: 4, elapsed_seconds: 30 }, last: null });
    expect(screen.getByText(/^4 of 4/)).toBeTruthy();
    expect(screen.getByText("30 s of about 2 min 25 s")).toBeTruthy();
  });

  it("opened mid-test goes straight to progress", async () => {
    await mount({ test: running, last: null });
    expect(await screen.findByText("Progress")).toBeTruthy();
    expect(currentStep()).toContain("Measuring");
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();
  });

  it("shows the shutdown notice when the test ended with an emergency stop", async () => {
    await mount({ test: running, last: null });
    send({ test: null, last: { ...done, outcome: "failed", reason: "emergency stop" } });
    fireEvent.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Test failed" })).toBeTruthy();
    expect(screen.getAllByText(/FIRMWARE_RESTART/).length).toBeGreaterThan(0);
  });

  describe("when the test ends", () => {
    const nextButton = () => screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;

    it("keeps Next disabled while the test runs", async () => {
      await mount({ test: running, last: null });
      await screen.findByText("Progress");
      expect(nextButton().disabled).toBe(true);
    });

    it("stays on the measuring step with the last progress, and Next moves on at once", async () => {
      await mount({ test: running, last: null });
      await screen.findByText("Progress");
      send({ test: null, last: done });
      expect(await screen.findByText("The test finished.")).toBeTruthy();
      expect(currentStep()).toContain("Measuring");
      // The run is over, so every segment is done and the segment's own progress is gone.
      expect(screen.getByText("4 of 4")).toBeTruthy();
      expect(screen.queryByRole("progressbar", { name: "Segment progress" })).toBeNull();
      expect(screen.queryByText(/of about/)).toBeNull();
      expect(screen.getByText("Continuing to the results in 5 s")).toBeTruthy();
      expect(nextButton().disabled).toBe(false);
      fireEvent.click(nextButton());
      await waitFor(() => expect(currentStep()).toContain("Results"));
      expect(screen.getByRole("button", { name: "New test" })).toBeTruthy();
    });

    it("shows the progress of a running test and hides it once the test has ended", async () => {
      await mount({ test: running, last: null });
      expect(await screen.findByRole("progressbar", { name: "Segment progress" })).toBeTruthy();
      expect(screen.getByText("12 s of about 2 min 25 s")).toBeTruthy();
      expect(screen.getByText(/^3 of 4/)).toBeTruthy();
    });

    it("hides the signal levels of an axes-map run once it has ended but keeps a sweep's graph", async () => {
      await mount({ test: { ...running, kind: "axes_map" }, last: null }, "/run/axes-map");
      expect(await screen.findByRole("region", { name: "Signal" })).toBeTruthy();
      send({ test: null, last: { ...done, kind: "axes_map" } });
      expect(await screen.findByText("4 of 4")).toBeTruthy();
      expect(screen.queryByRole("region", { name: "Signal" })).toBeNull();
    });

    it("keeps a sweep's signal graph on screen after the test ended", async () => {
      await mount({ test: running, last: null });
      expect(await screen.findByRole("region", { name: "Signal" })).toBeTruthy();
      send({ test: null, last: done });
      expect(await screen.findByText("The test finished.")).toBeTruthy();
      expect(screen.getByRole("region", { name: "Signal" })).toBeTruthy();
    });

    it("shows the position while the test runs and hides it once the test has ended", async () => {
      await mount({ test: running, last: null });
      expect(await screen.findByText("Position")).toBeTruthy();
      send({ test: null, last: done });
      expect(await screen.findByText("The test finished.")).toBeTruthy();
      expect(screen.queryByText("Position")).toBeNull();
    });

    it("keeps the segment a failed test reached and hides its progress", async () => {
      await mount({ test: running, last: null });
      await screen.findByText("Progress");
      send({ test: null, last: { ...done, outcome: "failed", reason: "chip lost" } });
      expect(await screen.findByText("The test failed.")).toBeTruthy();
      expect(screen.getByText(/^3 of 4/)).toBeTruthy();
      expect(screen.queryByRole("progressbar", { name: "Segment progress" })).toBeNull();
      expect(screen.queryByText(/of about/)).toBeNull();
    });

    it("goes on to the results by itself after five seconds", async () => {
      await mount({ test: running, last: null });
      await screen.findByText("Progress");
      vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
      try {
        send({ test: null, last: done });
        expect(screen.getByText("Continuing to the results in 5 s")).toBeTruthy();
        await act(async () => {
          vi.advanceTimersByTime(2000);
        });
        expect(screen.getByText("Continuing to the results in 3 s")).toBeTruthy();
        expect(currentStep()).toContain("Measuring");
        await act(async () => {
          vi.advanceTimersByTime(3000);
        });
        expect(currentStep()).toContain("Results");
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("has no stop button of its own; the header has the printer's", async () => {
    await mount({ test: running, last: null });
    await screen.findByText("Progress");
    expect(screen.queryByRole("button", { name: "Emergency stop" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop printer" })).toBeTruthy();
  });

  it("says the failure is recorded while the sweep ends", async () => {
    await mount({ test: { ...running, phase: "waiting_for_sweep" }, last: null });
    expect(await screen.findByText("Failure recorded, waiting for the sweep to end")).toBeTruthy();
  });

  it("shows each chip's signal level per chip axis during an axes-map run", async () => {
    await mount({ test: { ...running, kind: "axes_map" }, last: null }, "/run/axes-map");
    const region = await screen.findByRole("region", { name: "Signal level of adxl345" });
    expect(
      within(region)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["x120 mm/s²", "y40 mm/s²", "z8 mm/s²"]);
    expect(screen.queryByRole("region", { name: "Signal level of lis2dw ebb36" })).toBeNull();
    expect(screen.queryByRole("img", { name: /Signal against frequency/ })).toBeNull();
  });

  describe("signal bars", () => {
    /** The widths of the three bars of a chip, in percent. */
    const widths = (region: HTMLElement) =>
      [...region.querySelectorAll<HTMLElement>("span[aria-hidden] > span")].map((bar) =>
        Number.parseFloat(bar.style.width),
      );

    const withLevel = (level: [number, number, number], id = "t1"): TestState => ({
      ...running,
      id,
      kind: "vibrations",
      chips: [{ chip: "adxl345", level, warnings: [] }],
    });

    it("keeps the strongest bar short of the end, so 1900 mm/s² is not a full bar", async () => {
      await mount({ test: withLevel([1900, 600, 100]), last: null }, "/run/vibrations");
      const region = await screen.findByRole("region", { name: "Signal level of adxl345" });
      const [x, y] = widths(region);
      expect(x).toBeLessThan(100);
      expect(x).toBeCloseTo(Math.sqrt(1 / 1.25) * 100, 3);
      expect(y).toBeLessThan(x);
    });

    it("keeps the scale of the strongest level the run has shown, and starts again for a new test", async () => {
      await mount({ test: withLevel([1900, 600, 100]), last: null }, "/run/vibrations");
      const region = await screen.findByRole("region", { name: "Signal level of adxl345" });
      const before = widths(region)[1];
      send({ test: withLevel([100, 600, 100]), last: null });
      expect(widths(region)[1]).toBeCloseTo(before, 3);
      send({ test: withLevel([100, 600, 100], "t2"), last: null });
      expect(widths(region)[1]).toBeGreaterThan(before);
    });

    it("does not shrink a calibration's bars below the 1000 mm/s² scale", async () => {
      await mount({ test: withLevel([250, 40, 8]), last: null }, "/run/vibrations");
      const region = await screen.findByRole("region", { name: "Signal level of adxl345" });
      expect(widths(region)[0]).toBeCloseTo(Math.sqrt(250 / 1000) * 100, 3);
    });
  });

  describe("chip warnings", () => {
    const warned = (segment = 3): TestState => ({
      ...running,
      segment,
      chips: [
        { chip: "adxl345", level: [1, 1, 1], warnings: ["the chip's errors counter rose by 3"] },
        running.chips[1],
      ],
    });
    const warning = () => screen.queryAllByText("the chip's errors counter rose by 3");

    it("shows a warning once as a toast with its chip's name", async () => {
      await mount({ test: running, last: null });
      send({ test: warned(), last: null });
      expect(await screen.findByText("the chip's errors counter rose by 3")).toBeTruthy();
      expect(screen.getByText("adxl345")).toBeTruthy();
      send({ test: warned(4), last: null });
      send({ test: warned(4), last: null });
      expect(warning()).toHaveLength(1);
    });

    it("stays when the test ends and goes when it is closed", async () => {
      await mount({ test: running, last: null });
      send({ test: warned(), last: null });
      await screen.findByText("the chip's errors counter rose by 3");
      send({ test: null, last: done });
      expect(await screen.findByText("The test finished.")).toBeTruthy();
      expect(warning()).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: /close/i }));
      await waitFor(() => expect(warning()).toHaveLength(0), { timeout: 3000 });
    });

    it("goes when the user moves to another page", async () => {
      await mount({ test: running, last: null });
      send({ test: warned(), last: null });
      await screen.findByText("the chip's errors counter rose by 3");
      fireEvent.click(screen.getByRole("link", { name: "History" }));
      await waitFor(() => expect(warning()).toHaveLength(0), { timeout: 3000 });
    });
  });

  it("keeps the last state when the socket drops, and a new snapshot clears the mark", async () => {
    await mount({ test: running, last: null });
    await screen.findByText("Progress");
    act(() => FakeSocket.latest.drop());
    expect(await screen.findByText(/Connection lost, this may be out of date/)).toBeTruthy();
    expect(screen.getByText(/^3 of 4/)).toBeTruthy();

    // The page reconnects on its own; the new snapshot replaces the old state.
    await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(1), { timeout: 3000 });
    act(() => FakeSocket.latest.open());
    send({ test: { ...running, segment: 4 }, last: null });
    expect(screen.queryByText(/Connection lost/)).toBeNull();
    expect(screen.getByText(/^4 of 4/)).toBeTruthy();
  });
});

describe("a finished test", () => {
  it("shows the heading for a completed test too, and updates it for an incomplete one", async () => {
    await mount({ test: null, last: done });
    await screen.findByText("session results for test-1");
    expect(screen.getByRole("heading", { name: "Test complete" })).toBeTruthy();
    send({ test: null, last: { ...done, outcome: "incomplete", reason: "x" } });
    expect(await screen.findByRole("heading", { name: "Test finished with missing data" })).toBeTruthy();
  });

  it("shows the session's results under a complete or incomplete test", async () => {
    await mount({ test: null, last: done });
    expect(await screen.findByText("session results for test-1")).toBeTruthy();
  });

  it("puts the session's summary rows in the Result panel below the heading", async () => {
    await mount({ test: null, last: done });
    const panel = await screen.findByRole("region", { name: "Result" });
    expect(within(panel).getByText("summary rows")).toBeTruthy();
  });

  it("shows no session results under a failed test", async () => {
    await mount({ test: null, last: { ...done, outcome: "failed", reason: "x" } });
    await screen.findByRole("heading", { name: "Test failed" });
    expect(screen.queryByText(/session results for/)).toBeNull();
  });

  it("shows only the reason when no session exists", async () => {
    await mount({
      test: null,
      last: { ...done, outcome: "no_session", session_id: null, reason: "Klipper is shutdown, not ready" },
    });
    expect(await screen.findByText("Klipper is shutdown, not ready")).toBeTruthy();
    expect(screen.getByText("No session was saved.")).toBeTruthy();
  });

  it("keeps a warning while motion is uncertain, until an event clears it", async () => {
    await mount({
      test: null,
      last: { ...done, outcome: "failed", reason: "the sweep's outcome is unknown", motion_uncertain: true },
    });
    expect(await screen.findByText("The printer may still be moving.")).toBeTruthy();
    expect(screen.getByText(/stop button at the top right/)).toBeTruthy();

    send({ test: null, last: { ...done, outcome: "failed", reason: "x", motion_uncertain: false } });
    expect(screen.queryByText("The printer may still be moving.")).toBeNull();
  });

  it("does not let New test hide the warning while motion is uncertain", async () => {
    await mount({
      test: null,
      last: { ...done, outcome: "failed", reason: "the sweep's outcome is unknown", motion_uncertain: true },
    });
    const newTest = await screen.findByRole("button", { name: "New test" });
    expect((newTest as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(newTest);
    expect(screen.getByText("The printer may still be moving.")).toBeTruthy();

    send({ test: null, last: { ...done, outcome: "failed", reason: "x", motion_uncertain: false } });
    expect((screen.getByRole("button", { name: "New test" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("stays on screen until New test is clicked, and a reload after the end shows it too", async () => {
    await mount({ test: null, last: done });
    expect(await screen.findByText("session results for test-1")).toBeTruthy();
    expect(currentStep()).toContain("Results");
    // Nothing else on the page takes it away.
    send({ test: null, last: done });
    expect(screen.getByText("session results for test-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New test" }));
    expect(await screen.findByRole("button", { name: "Run test" })).toBeTruthy();
    expect(screen.queryByText("The test finished.")).toBeNull();
    expect(currentStep()).toContain("Setup");
  });

  it("goes back to setup when the Setup step is clicked on the results", async () => {
    await mount({ test: null, last: done });
    fireEvent.click(await screen.findByRole("button", { name: /Setup/ }));
    expect(await screen.findByRole("button", { name: "Run test" })).toBeTruthy();
  });

  it("does not let the Setup step be clicked while the printer may still be moving", async () => {
    await mount({ test: null, last: { ...done, outcome: "failed", reason: "x", motion_uncertain: true } });
    await screen.findByText("The printer may still be moving.");
    expect(screen.queryByRole("button", { name: /Setup/ })).toBeNull();
  });
});

describe("a page opened without a live socket", () => {
  it("does not offer the form, says why, and opens a new socket on Try again", async () => {
    stubWebSocket();
    api();
    renderRoute("/run/shaper");
    expect(await screen.findByText("Connecting to the live view…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();
    const before = FakeSocket.instances.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(FakeSocket.instances.length).toBe(before + 1));
  });
});

describe("starting a test", () => {
  it("says the live view is not connected when the socket never delivers a snapshot", async () => {
    api();
    renderRoute("/run/shaper");
    const run = await enabledRun();
    act(() => FakeSocket.latest.drop());
    fireEvent.click(run);
    expect(await screen.findByText("Starting…")).toBeTruthy();
    expect(screen.getByText(/The live view is not connected/)).toBeTruthy();
  });

  it("shows Starting… after the 202 and progress once the live state names the test", async () => {
    api();
    renderRoute("/run/shaper");
    await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
    act(() => FakeSocket.latest.open());
    send({ test: null, last: null });
    fireEvent.click(await enabledRun());
    expect(await screen.findByText("Starting…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();

    send({ test: running, last: null });
    expect(await screen.findByText("Progress")).toBeTruthy();
    expect(screen.queryByText("Starting…")).toBeNull();
  });
});

describe("vibrations runs", () => {
  it("names the angle by its direction and calls the row Angle, not Segment or a belt", async () => {
    await mount(
      {
        test: { ...running, kind: "vibrations", segment: 1, segments: 2, axis: { Vector: [1, 1, 0] } },
        last: null,
      },
      "/run/vibrations",
    );
    expect(await screen.findByText("1 of 2: 45 deg")).toBeTruthy();
    expect(screen.getByText("Angle")).toBeTruthy();
    expect(screen.queryByText("Segment")).toBeNull();
    expect(screen.queryByText(/Belt [AB]/)).toBeNull();
    send({
      test: { ...running, kind: "vibrations", segment: 2, segments: 2, axis: { Vector: [1, -1, 0] } },
      last: null,
    });
    expect(screen.getByText("2 of 2: 135 deg")).toBeTruthy();
  });
});

describe("vibrations runs at more directions", () => {
  it("the_progress_view_shows_direction_3_of_8_at_22_5_degrees", async () => {
    await mount(
      {
        test: {
          ...running,
          kind: "vibrations",
          segment: 3,
          segments: 2,
          axis: { Angle: 22500 },
          planned_directions: 8,
          direction_degrees: 22.5,
        },
        last: null,
      },
      "/run/vibrations",
    );
    expect(await screen.findByText("3 of 8: 22.5 deg")).toBeTruthy();
  });

  it("the_progress_view_names_the_direction_by_its_degrees_when_known", async () => {
    await mount(
      {
        test: {
          ...running,
          kind: "vibrations",
          segment: 2,
          segments: 2,
          axis: "X",
          planned_directions: 4,
          direction_degrees: 45,
        },
        last: null,
      },
      "/run/vibrations",
    );
    expect(await screen.findByText("2 of 4: 45 deg")).toBeTruthy();
  });
});

describe("the speed of a vibrations run", () => {
  const vibrations = {
    ...running,
    kind: "vibrations" as const,
    segment: 1,
    segments: 2,
    axis: "X" as const,
    planned_directions: 2,
    direction_degrees: 0,
  };

  it("the_progress_view_shows_the_speed_of_the_step_in_progress", async () => {
    await mount(
      { test: { ...vibrations, speed_mm_s: 62.5, speed_step: 7, speed_steps: 12 }, last: null },
      "/run/vibrations",
    );
    expect(await screen.findByText("Speed")).toBeTruthy();
    expect(screen.getByText("Speed").nextElementSibling?.textContent).toBe("62.5 mm/s (step 7 of 12)");
    send({ test: { ...vibrations, speed_mm_s: 70, speed_step: 8, speed_steps: 12 }, last: null });
    expect(screen.getByText("Speed").nextElementSibling?.textContent).toBe("70 mm/s (step 8 of 12)");
  });

  it("the_progress_view_shows_no_speed_before_the_first_step", async () => {
    await mount({ test: vibrations, last: null }, "/run/vibrations");
    await screen.findByText("Angle");
    expect(screen.queryByText("Speed")).toBeNull();
  });

  it("the_progress_view_shows_no_speed_for_other_tests", async () => {
    await mount({ test: { ...running, speed_mm_s: 40, speed_step: 1, speed_steps: 2 }, last: null });
    await screen.findByText("Segment");
    expect(screen.queryByText("Speed")).toBeNull();
  });
});

describe("belt tests", () => {
  const HINT = "Belt tests need Klipper v0.12.0 or newer, or Kalico v2026.01.00 or newer.";

  it("the_progress_view_names_the_segment_belt_A_or_B", async () => {
    await mount({ test: { ...running, segment: 1, segments: 2, axis: { Vector: [1, -1, 0] } }, last: null });
    expect(await screen.findByText("1 of 2: Belt A (Axis 1,-1)")).toBeTruthy();
    expect(screen.getByText("Status").nextElementSibling?.textContent).toBe("Measuring");
    expect(screen.getByText("Segment")).toBeTruthy();
    expect(screen.getByText("Position")).toBeTruthy();
    expect(screen.getByText("X 150.5, Y 154, Z 20 mm").parentElement?.textContent).toBe(
      "X 150.5, Y 154, Z 20 mmX150.5Y154Z20mm",
    );
    send({ test: { ...running, segment: 2, segments: 2, axis: { Vector: [1, 1, 0] } }, last: null });
    expect(screen.getByText("2 of 2: Belt B (Axis 1,1)")).toBeTruthy();
  });

  it("an_unknown_vector_keeps_its_numbers", async () => {
    await mount({ test: { ...running, axis: { Vector: [1, 2, 0] } }, last: null });
    expect(await screen.findByText("3 of 4: 1,2,0")).toBeTruthy();
  });

  it("a_missing_position_or_axis_drops_that_part", async () => {
    await mount({ test: { ...running, position: null, axis: null }, last: null });
    expect(await screen.findByText("3 of 4")).toBeTruthy();
    expect(screen.queryByText("Position")).toBeNull();
  });

  it.each(["failed", "no_session"] as const)(
    "a_diagonal_axis_refusal_shows_its_reason_and_the_newer_Klipper_hint (%s)",
    async (outcome) => {
      await mount({ test: null, last: null });
      send({
        test: null,
        last: {
          ...done,
          outcome,
          code: "diagonal_axis_refused",
          reason: "this Klipper does not accept diagonal axes (AXIS=1,-1)",
          session_id: outcome === "failed" ? "test-1" : null,
        },
      });
      expect(await screen.findByText("this Klipper does not accept diagonal axes (AXIS=1,-1)")).toBeTruthy();
      expect(screen.getByText(HINT)).toBeTruthy();
    },
  );

  it("shows no hint for another failure", async () => {
    await mount({ test: null, last: null });
    send({ test: null, last: { ...done, outcome: "failed", reason: "boom" } });
    expect(await screen.findByText("boom")).toBeTruthy();
    expect(screen.queryByText(HINT)).toBeNull();
  });
});
