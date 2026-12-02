import type { ECharts } from "echarts/core";
import { describe, expect, it, vi } from "vitest";

import { joinZoomLink } from "./zoomLink";

type Handler = () => void;

interface FakeChart {
  chart: ECharts;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  dispatchAction: ReturnType<typeof vi.fn>;
  getOption: ReturnType<typeof vi.fn>;
  handlers: Map<string, Handler>;
  fire: (event: string) => void;
}

function makeChart(start = 0, end = 100): FakeChart {
  const handlers = new Map<string, Handler>();
  const on = vi.fn((event: string, handler: Handler) => {
    handlers.set(event, handler);
  });
  const off = vi.fn((event: string) => {
    handlers.delete(event);
  });
  const dispatchAction = vi.fn();
  const getOption = vi.fn(() => ({ dataZoom: [{ start, end }] }));
  const chart = { on, off, dispatchAction, getOption } as unknown as ECharts;
  return { chart, on, off, dispatchAction, getOption, handlers, fire: (event: string) => handlers.get(event)?.() };
}

describe("zoomLink", () => {
  it("copies_a_zoom_window_to_the_other_charts_of_the_link", () => {
    const a = makeChart(20, 60);
    const b = makeChart();
    const leaveA = joinZoomLink(a.chart, "k");
    const leaveB = joinZoomLink(b.chart, "k");
    try {
      b.dispatchAction.mockClear();
      a.fire("dataZoom");
      expect(b.dispatchAction).toHaveBeenCalledWith({ type: "dataZoom", dataZoomIndex: 0, start: 20, end: 60 });
      expect(a.dispatchAction).not.toHaveBeenCalled();
    } finally {
      leaveA();
      leaveB();
    }
  });

  it("does_not_echo_a_window_back", () => {
    const a = makeChart(20, 60);
    const b = makeChart();
    b.dispatchAction.mockImplementation(() => {
      b.handlers.get("dataZoom")?.();
    });
    const leaveA = joinZoomLink(a.chart, "k");
    const leaveB = joinZoomLink(b.chart, "k");
    try {
      a.fire("dataZoom");
      expect(a.dispatchAction).not.toHaveBeenCalled();
    } finally {
      leaveA();
      leaveB();
    }
  });

  it("reset_resets_the_window_of_the_others_without_a_restore", () => {
    const a = makeChart(20, 60);
    const b = makeChart();
    const leaveA = joinZoomLink(a.chart, "k");
    const leaveB = joinZoomLink(b.chart, "k");
    try {
      b.dispatchAction.mockClear();
      a.fire("restore");
      expect(b.dispatchAction).toHaveBeenCalledWith({ type: "dataZoom", dataZoomIndex: 0, start: 0, end: 100 });
      for (const [action] of b.dispatchAction.mock.calls as [{ type: string }][]) {
        expect(action.type).toBe("dataZoom");
      }
    } finally {
      leaveA();
      leaveB();
    }
  });

  it("a_new_member_takes_the_current_window", () => {
    const a = makeChart(10, 30);
    const b = makeChart();
    const leaveA = joinZoomLink(a.chart, "k");
    try {
      const leaveB = joinZoomLink(b.chart, "k");
      try {
        expect(b.dispatchAction).toHaveBeenCalledWith({ type: "dataZoom", dataZoomIndex: 0, start: 10, end: 30 });
      } finally {
        leaveB();
      }
    } finally {
      leaveA();
    }
  });

  it("charts_of_other_links_are_left_alone", () => {
    const a = makeChart(20, 60);
    const c = makeChart();
    const leaveA = joinZoomLink(a.chart, "k");
    const leaveC = joinZoomLink(c.chart, "other");
    try {
      a.fire("dataZoom");
      expect(c.dispatchAction).not.toHaveBeenCalled();
    } finally {
      leaveA();
      leaveC();
    }
  });

  it("leaving_stops_the_link", () => {
    const a = makeChart();
    const b = makeChart(20, 60);
    const leaveA = joinZoomLink(a.chart, "k");
    const leaveB = joinZoomLink(b.chart, "k");
    a.dispatchAction.mockClear();
    leaveA();
    expect(a.off).toHaveBeenCalledWith("dataZoom", expect.any(Function));
    b.fire("dataZoom");
    expect(a.dispatchAction).not.toHaveBeenCalled();
    leaveB();
  });
});
