import { QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@mjonuschat/ui-kit/ui/tooltip";
import { createQueryClient } from "@/lib/api/queries";
import type { Spectrum } from "@/lib/generated/Spectrum";
import { chip, chipsSnapshot } from "@/test/capture";
import { apiPath, stubApiWithStatus } from "@/test/status";
import { FakeSocket, stubWebSocket } from "@/test/websocket";
import type { SpectrumResponse } from "@/stream/spectrumHandler";
import type { SpectrumWorkerLike } from "@/stream/useSpectra";
import { renderRoute } from "@/test/render";

import { StreamPage } from "./StreamPage";

// The chart is a canvas, so the test reads the props the page gives it.
vi.mock("./SpectrumChart", () => ({
  SpectrumChart: (props: {
    chips: unknown[];
    maxHz: number;
    frequencyOfInterest: number | null;
    onPick: (hz: number) => void;
  }) => (
    <div>
      <pre data-testid="spectrum-chart">
        {JSON.stringify({ chips: props.chips, maxHz: props.maxHz, frequencyOfInterest: props.frequencyOfInterest })}
      </pre>
      <button type="button" onClick={() => props.onPick(52.4)}>
        pick a peak
      </button>
      <button type="button" onClick={() => props.onPick(204.2)}>
        pick above the hold range
      </button>
    </div>
  ),
}));
// The vibration strip's chart is a canvas too, so the test reads the options the page gives it.
type BandChart = { option: { series: { name: string; data: [number, number][] }[] } };
let bandChart: BandChart | undefined;
const band = () => bandChart as BandChart;
vi.mock("@/components/charts/EChart", () => ({
  EChart: (props: BandChart) => {
    bandChart = props;
    return <div data-testid="band-chart" />;
  },
}));
vi.mock("./SignalStrips", () => ({ SignalStrips: () => <div data-testid="strips" /> }));
vi.mock("./Spectrogram", () => ({
  Spectrogram: (props: { scale: { current: () => { low: number; range: number } } }) => (
    <div data-testid="spectrogram">{JSON.stringify(props.scale.current())}</div>
  ),
}));

const HELLO = {
  type: "hello",
  printing: false,
  defaults: { max_hz: 200, updates_per_second: 10 },
  limits: { max_updates_per_second: 20, max_hz: 800, max_chips: 4 },
};

function streamHeader(chipName: string, index: number) {
  return {
    type: "stream",
    chip: chipName,
    index,
    rate_hz: 800,
    input_rate_hz: 3200,
    configured_rate_hz: 3200,
    factor: 4,
    max_hz: 200,
    updates_per_second: 10,
  };
}

function health(chipName: string, over: Record<string, unknown> = {}) {
  return {
    type: "health",
    chip: chipName,
    measured_rate_hz: 3190,
    configured_rate_hz: 3200,
    overflows: 3,
    errors: 1,
    dropped_frames: 7,
    warnings: [],
    ...over,
  };
}

const spectrum = (level: number): Spectrum => ({
  freq_bins: [0, 10, 20],
  psd_x: [level, level, level],
  psd_y: [level, level, level],
  psd_z: [level, level, level],
  psd_sum: [level, level, level],
});

class FakeWorker implements SpectrumWorkerLike {
  onmessage: SpectrumWorkerLike["onmessage"] = null;
  posted: unknown[] = [];
  postMessage(message: unknown) {
    this.posted.push(message);
  }
  terminate() {}
  emit(message: SpectrumResponse) {
    this.onmessage?.({ data: message } as MessageEvent<SpectrumResponse>);
  }
}

let worker: FakeWorker;
const names = ["a1", "a2", "a3", "a4", "a5"];

function open(count = 2, client = createQueryClient()) {
  worker = new FakeWorker();
  stubApiWithStatus((call) =>
    apiPath(call) === "chips"
      ? { body: chipsSnapshot({ chips: names.slice(0, count).map((n) => chip(n)) }) }
      : { status: 404, body: { error: "not_found", message: "no" } },
  );
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider delay={0}>
        <StreamPage createWorker={() => worker} />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

const socket = () => FakeSocket.latest;
const server = (message: unknown) => act(() => socket().send(message));
async function connect(hello: unknown = HELLO) {
  act(() => {
    socket().open();
    socket().send(hello);
  });
  await screen.findByLabelText("Stream a1");
}
const sent = () => socket().sent.map((m) => JSON.parse(m));
async function choose(label: string, option: string | RegExp) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  const item = await screen.findByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.pointerUp(item);
  fireEvent.click(item);
}
const pick = (name: string) => fireEvent.click(screen.getByLabelText(`Stream ${name}`));
const chartProps = () => JSON.parse(screen.getByTestId("spectrum-chart").textContent ?? "");

describe("the stream page", () => {
  beforeEach(() => {
    stubWebSocket();
    window.localStorage.clear();
  });

  it("subscribes with the Hello defaults when a chip is picked", async () => {
    open();
    await connect();
    pick("a1");
    expect(sent()).toEqual([{ type: "subscribe", chip: "a1", max_hz: 200, updates_per_second: 10 }]);
  });

  it("has the excitation panel, which opens no socket until a hold starts", async () => {
    open();
    await connect();
    expect(screen.getByRole("region", { name: "Excitation" })).toBeTruthy();
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("keeps Start disabled until the daemon has started a chip's stream", async () => {
    open();
    await connect();
    pick("a1");
    fireEvent.change(screen.getByLabelText("Acceleration per Hz"), { target: { value: "60" } });
    const start = screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;
    expect(start.disabled).toBe(true);
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(start.disabled).toBe(false);
  });

  it("keeps Start disabled for a chip whose subscription was refused or whose stream closed", async () => {
    open();
    await connect();
    pick("a1");
    fireEvent.change(screen.getByLabelText("Acceleration per Hz"), { target: { value: "60" } });
    const start = screen.getByRole("button", { name: "Start" }) as HTMLButtonElement;
    server({ type: "refused", chip: "a1", reason: "no such chip" });
    expect(start.disabled).toBe(true);
    pick("a1");
    pick("a2");
    server(streamHeader("a2", 1));
    expect(start.disabled).toBe(false);
    server({ type: "closed", chip: "a2", reason: "the chip went away" });
    expect(start.disabled).toBe(true);
  });

  it("shares one colour scale between spectrograms, automatic until fixed limits are typed", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    const min = screen.getByLabelText("Spectrogram minimum") as HTMLInputElement;
    const max = screen.getByLabelText("Spectrogram maximum") as HTMLInputElement;
    expect(min.disabled).toBe(true);
    expect(max.disabled).toBe(true);
    expect(screen.getByRole("img", { name: /colour scale from/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Auto scale" }));
    expect(min.disabled).toBe(false);
    expect(min.value).toBe("1");
    expect(max.value).toBe("10");
    fireEvent.change(min, { target: { value: "100" } });
    fireEvent.change(max, { target: { value: "100000" } });
    expect(JSON.parse(screen.getByTestId("spectrogram").textContent ?? "")).toEqual({ low: 2, range: 3 });
    fireEvent.change(max, { target: { value: "50" } });
    expect(JSON.parse(screen.getByTestId("spectrogram").textContent ?? "").range).not.toBe(3);
  });

  it("shows the live spectrum above the signals", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    const chart = screen.getByTestId("spectrum-chart");
    const strips = screen.getByTestId("strips");
    expect(chart.compareDocumentPosition(strips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("offers a picked frequency to the hold panel and draws no line while idle", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(chartProps().frequencyOfInterest).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pick a peak" }));
    expect(chartProps().frequencyOfInterest).toBeNull();
    expect((screen.getByLabelText("Frequency") as HTMLInputElement).value).toBe("52.4");
  });

  it("shows the vibration around a picked frequency, per chip, once a frequency is picked", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(screen.queryByRole("region", { name: "Vibration around the frequency of interest" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "pick a peak" }));
    expect(screen.getByRole("region", { name: "Vibration around the frequency of interest" })).toBeTruthy();
    expect(screen.getByText("Vibration around 52.4 Hz")).toBeTruthy();
    expect(band().option.series.map((s) => s.name)).toEqual(["a1"]);
    // Every new spectrum adds a point.
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(2), peaks: [], noise: null }));
    expect(band().option.series[0].data.length).toBeGreaterThan(1);
  });

  it("measures a wider band when the band width is changed", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    fireEvent.click(screen.getByRole("button", { name: "pick a peak" }));
    const toggle = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
    expect(toggle("Plus or minus 2 Hz").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle("Plus or minus 5 Hz"));
    expect(toggle("Plus or minus 5 Hz").getAttribute("aria-pressed")).toBe("true");
    expect(toggle("Plus or minus 2 Hz").getAttribute("aria-pressed")).toBe("false");
  });

  it("draws the line at a running hold's frequency, ramps included, and removes it when the hold ends", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    fireEvent.change(screen.getByLabelText("Acceleration per Hz"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const hold = FakeSocket.latest;
    expect(FakeSocket.instances).toHaveLength(2);
    act(() => hold.open());
    act(() => hold.send({ type: "started", id: "hold-1" }));
    const state = (frequency: number) => ({
      type: "state",
      phase: "holding",
      elapsed_seconds: 1,
      frequency,
      axis: "X",
      acceleration: 60 * frequency,
      accel_limit: 60 * frequency,
    });
    act(() => hold.send(state(25)));
    expect(chartProps().frequencyOfInterest).toBe(25);
    act(() => hold.send(state(40)));
    expect(chartProps().frequencyOfInterest).toBe(40);
    fireEvent.click(screen.getByRole("button", { name: "pick a peak" }));
    expect(hold.sent.map((m) => JSON.parse(m)).at(-1)).toEqual({ type: "set", frequency: 52.4 });
    act(() => hold.send(state(52.4)));
    expect(chartProps().frequencyOfInterest).toBe(52.4);
    act(() => hold.send({ type: "ended", reason: "stopped", restore: "done" }));
    expect(chartProps().frequencyOfInterest).toBeNull();
  });

  it("moves the marker but does not retarget a running hold above its range", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    fireEvent.change(screen.getByLabelText("Acceleration per Hz"), { target: { value: "60" } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    const hold = FakeSocket.latest;
    act(() => hold.open());
    act(() => hold.send({ type: "started", id: "hold-1" }));
    const sets = () => hold.sent.map((m) => JSON.parse(m)).filter((m) => m.type === "set");
    fireEvent.click(screen.getByRole("button", { name: "pick above the hold range" }));
    expect(sets()).toEqual([]);
    expect(chartProps().frequencyOfInterest).toBe(204.2);
  });

  it("offers no chip before Hello arrives, then subscribes with the Hello defaults", async () => {
    open();
    act(() => socket().open());
    await screen.findByText(/Waiting for the daemon/);
    expect(screen.queryByLabelText("Stream a1")).toBeNull();
    server(HELLO);
    pick("a1");
    expect(sent()).toEqual([{ type: "subscribe", chip: "a1", max_hz: 200, updates_per_second: 10 }]);
  });

  it("shows an empty state without a connection", async () => {
    open();
    expect(screen.getByText(/Not connected to the daemon/)).toBeTruthy();
  });

  it("disables a fifth chip with the reason", async () => {
    open(5);
    await connect();
    for (const n of names.slice(0, 4)) pick(n);
    expect(screen.getByRole("switch", { name: "Stream a5" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText("at most 4 chips at once")).toBeTruthy();
    expect(screen.getByRole("switch", { name: "Stream a1" }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("lists each chip in a table with its rate and the highest frequency it can show", async () => {
    open();
    await connect();
    for (const name of ["Chip", "Type", "Rate", "Max frequency", "Status"]) {
      expect(screen.getByRole("columnheader", { name })).toBeTruthy();
    }
    expect(screen.getAllByText("3200 Hz").length).toBeGreaterThan(0);
    expect(screen.getAllByText("1600 Hz").length).toBeGreaterThan(0);
    expect(screen.queryByText("unchecked")).toBeNull();
  });

  it("shows an empty state with Enable all while no chip is on", async () => {
    open();
    await connect();
    expect(screen.getByText("No sources enabled")).toBeTruthy();
    expect(screen.getByText("Please enable at least one chip to stream data from.")).toBeTruthy();
    pick("a1");
    expect(screen.queryByText("No sources enabled")).toBeNull();
    pick("a1");
    expect(screen.getByText("No sources enabled")).toBeTruthy();
  });

  it("turns every chip on with Enable all, up to the most that can stream", async () => {
    open(5);
    await connect();
    fireEvent.click(screen.getByRole("button", { name: "Enable all" }));
    expect(sent().map((m) => m.chip)).toEqual(["a1", "a2", "a3", "a4"]);
    expect(sent()[0]).toEqual({ type: "subscribe", chip: "a1", max_hz: 200, updates_per_second: 10 });
    expect(screen.queryByText("No sources enabled")).toBeNull();
    expect(screen.getByRole("switch", { name: "Stream a4" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("switch", { name: "Stream a5" }).getAttribute("aria-checked")).toBe("false");
  });

  it("streams the chips that were on the last time the page was open", async () => {
    open(3);
    await connect();
    pick("a1");
    pick("a2");
    pick("a1");
    cleanup();

    open(3);
    await connect();

    expect(screen.getByLabelText("Stream a2").getAttribute("aria-checked")).toBe("true");
    expect(screen.getByLabelText("Stream a1").getAttribute("aria-checked")).toBe("false");
    expect(sent()).toEqual([{ type: "subscribe", chip: "a2", max_hz: 200, updates_per_second: 10 }]);
  });

  it("restores from a fresh chip list, not the one cached by an earlier visit", async () => {
    window.localStorage.setItem("wobblescope-live-chips", JSON.stringify(["a2"]));
    const client = createQueryClient();
    open(1, client);
    await connect();
    cleanup();

    open(2, client);
    act(() => {
      socket().open();
      socket().send(HELLO);
    });
    await screen.findByLabelText("Stream a2");

    expect(sent().map((m) => m.chip)).toEqual(["a2"]);
  });

  it("restores only remembered chips that exist, up to the most that can stream", async () => {
    window.localStorage.setItem("wobblescope-live-chips", JSON.stringify(["gone", "a1", "a2", "a3", "a4", "a5"]));
    open(5);
    await connect();

    expect(sent().map((m) => m.chip)).toEqual(["a1", "a2", "a3", "a4"]);
  });

  it("unsubscribes when a chip is cleared", async () => {
    open();
    await connect();
    pick("a1");
    pick("a1");
    expect(sent()[1]).toEqual({ type: "unsubscribe", chip: "a1" });
  });

  it("passes the chosen spectrum axes to every chip", async () => {
    open();
    await connect();
    pick("a1");
    pick("a2");
    server(streamHeader("a1", 0));
    server(streamHeader("a2", 1));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    act(() => worker.emit({ type: "spectrum", chip: "a2", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(chartProps().chips.map((c: { axes: string[] }) => c.axes)).toEqual([["sum"], ["sum"]]);
    fireEvent.click(screen.getByRole("button", { name: "X" }));
    fireEvent.click(screen.getByRole("button", { name: "Total" }));
    expect(chartProps().chips.map((c: { axes: string[] }) => c.axes)).toEqual([["x"], ["x"]]);
  });

  it("keeps at least one spectrum axis on", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    fireEvent.click(screen.getByRole("button", { name: "Total" }));
    expect(chartProps().chips[0].axes).toEqual(["sum"]);
  });

  it("sends Subscribe again when the range changes", async () => {
    open();
    await connect();
    pick("a1");
    await choose("Frequency range", "400 Hz");
    expect(sent().at(-1)).toEqual({ type: "subscribe", chip: "a1", max_hz: 400, updates_per_second: 10 });
  });

  it("sends Subscribe again when the update rate changes", async () => {
    open();
    await connect();
    pick("a1");
    await choose("Refresh rate", "5 Hz");
    expect(sent().at(-1)).toEqual({ type: "subscribe", chip: "a1", max_hz: 200, updates_per_second: 5 });
  });

  it("sends the daemon's limit for Max and leaves each chip to clamp it", async () => {
    open();
    await connect();
    pick("a1");
    await choose("Frequency range", "Max");
    expect(sent().at(-1).max_hz).toBe(800);
  });

  it("resets the peak hold to the current spectrum", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(9), peaks: [], noise: null }));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(2), peaks: [], noise: null }));
    expect(chartProps().chips[0].peakHold).toEqual([9, 9, 9]);
    fireEvent.click(screen.getByRole("button", { name: "Reset peak hold" }));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(2), peaks: [], noise: null }));
    expect(chartProps().chips[0].peakHold).toEqual([2, 2, 2]);
  });

  it.skip("keeps the chart as it was while paused", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(5), peaks: [], noise: null }));
    expect(chartProps().chips[0].spectrum.psd_sum).toEqual([1, 1, 1]);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(7), peaks: [], noise: null }));
    expect(chartProps().chips[0].spectrum.psd_sum).toEqual([7, 7, 7]);
  });

  it("starts with a one second spectrum window", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    const configure = worker.posted.find((m) => (m as { type: string }).type === "configure");
    expect(configure).toMatchObject({ chip: "a1", windowSeconds: 1 });
    expect(screen.getByRole("combobox", { name: "Averaging time" }).textContent).toContain("Balanced");
  });

  it.skip("stops feeding the worker while paused and keeps the socket", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    const frame = () => {
      const buffer = new ArrayBuffer(28);
      const view = new DataView(buffer);
      view.setUint16(0, 0, true);
      view.setUint32(12, 1, true);
      act(() => socket().sendBinary(buffer));
    };
    const frames = () => worker.posted.filter((m) => (m as { type: string }).type === "frame").length;
    frame();
    expect(frames()).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    frame();
    expect(frames()).toBe(1);
    expect(socket().closed).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    frame();
    expect(frames()).toBe(2);
  });

  it("carries the selected index as the colour of a chip whose earlier chip has no spectrum", async () => {
    open();
    await connect();
    pick("a1");
    pick("a2");
    server(streamHeader("a1", 0));
    server(streamHeader("a2", 1));
    act(() => worker.emit({ type: "spectrum", chip: "a2", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(chartProps().chips).toHaveLength(1);
    expect(chartProps().chips[0]).toMatchObject({ chip: "a2", colorIndex: 1 });
  });

  it("draws the spectrum to the highest range the chips announce", async () => {
    open();
    await connect();
    pick("a1");
    pick("a2");
    server({ ...streamHeader("a1", 0), max_hz: 1592 });
    server({ ...streamHeader("a2", 1), max_hz: 804 });
    act(() => worker.emit({ type: "spectrum", chip: "a1", spectrum: spectrum(1), peaks: [], noise: null }));
    expect(chartProps().maxHz).toBe(1592);
  });

  it("offers 100, 200, 400, 800 and Max", async () => {
    open();
    await connect();
    fireEvent.click(screen.getByRole("combobox", { name: "Frequency range" }));
    const names = (await screen.findAllByRole("option")).map((o) => o.textContent);
    expect(names).toEqual(expect.arrayContaining(["100 Hz", "200 Hz", "400 Hz", "800 Hz", "Max"]));
  });

  it("says a print is running only while one is", async () => {
    open();
    await connect({ ...HELLO, printing: true });
    expect(screen.getByText("A print is running: showing a lower update rate")).toBeTruthy();
  });

  it("does not mention a print when none runs", async () => {
    open();
    await connect();
    expect(screen.queryByText(/A print is running/)).toBeNull();
  });

  it("turns only the closed chip red", async () => {
    open();
    await connect();
    pick("a1");
    pick("a2");
    server(streamHeader("a1", 0));
    server(streamHeader("a2", 1));
    server({ type: "closed", chip: "a1", reason: "the chip went away" });
    expect(screen.getByTestId("health-a1").dataset.tone).toBe("error");
    expect(screen.getByTestId("health-a1").getAttribute("aria-label")).toContain("Closed: the chip went away");
    expect(screen.getByTestId("health-a2").dataset.tone).toBe("ok");
  });

  it("shows the counts, and amber for a warning", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    server(health("a1", { warnings: ["rate is low"] }));
    const badge = screen.getByTestId("health-a1");
    expect(badge.dataset.tone).toBe("warning");
    const details = badge.getAttribute("aria-label") ?? "";
    expect(badge.textContent).toContain("3190 / 3200 Hz");
    expect(details).toContain("Rate: 3190 Hz of 3200 Hz");
    expect(details).toContain("Overflows: 3");
    expect(details).toContain("Errors: 1");
    expect(details).toContain("Dropped frames: 7");
    expect(details).toContain("rate is low");
  });

  it("shows the counts and warnings in a tooltip on the dot", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    server(health("a1", { warnings: ["rate is low"] }));
    fireEvent.focus(screen.getByTestId("health-a1"));
    expect(await screen.findByText(/Overflows: 3/)).toBeTruthy();
    expect(screen.getByText("rate is low")).toBeTruthy();
  });

  it("says not reported and not configured when the chip gives none", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    server(health("a1", { overflows: null, errors: null, configured_rate_hz: null }));
    const text = screen.getByTestId("health-a1").getAttribute("aria-label") ?? "";
    expect(text).toContain("Overflows: not reported");
    expect(text).toContain("Errors: not reported");
    expect(text).toContain("not configured");
  });

  it("shows a worker failure in the chip badge", async () => {
    open();
    await connect();
    pick("a1");
    server(streamHeader("a1", 0));
    act(() => worker.emit({ type: "error", chip: "a1", message: "wasm failed" }));
    const badge = screen.getByTestId("health-a1");
    expect(badge.dataset.tone).toBe("error");
    expect(badge.getAttribute("aria-label")).toContain("wasm failed");
  });

  it("has a Live view link under Measure in the sidebar", async () => {
    stubApiWithStatus(() => ({ status: 404, body: { error: "not_found", message: "no" } }));
    renderRoute("/sessions");
    const link = await screen.findByRole("link", { name: "Live view" });
    expect(link.getAttribute("href")).toBe("/stream");
  });
});
