import { QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setResultsLayout } from "@/lib/resultsLayout";

import { createQueryClient } from "@/lib/api/queries";
import type { SessionKind } from "@/lib/generated/SessionKind";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import { analysis, beltsComparison, decision, twoAxisMeta } from "@/test/fixtures";
import { fakeSelect, fakeSnippet } from "@/test/selection";
import { stubApiWithStatus as stubApi } from "@/test/status";
import { summary } from "@/test/summaries";

import { SessionResults } from "./SessionResults";

const fake = vi.hoisted(() => ({
  analyze: vi.fn(),
  spectrogram: vi.fn(),
  belts: vi.fn(),
  vibrations: vi.fn(),
  forget: vi.fn(),
  select: vi.fn(),
  prefetch: vi.fn(),
}));

vi.mock("@/analysis/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/analysis/client")>()),
  getAnalysisClient: () => fake,
}));
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

function vectorMeta(): SessionMeta {
  const meta = twoAxisMeta();
  meta.probe_points = [{ position: [10, 20, 30] }, { position: null }];
  meta.segments = [
    { ...meta.segments[0], axis: { Vector: [1, -1, 0] }, point: 0 },
    { ...meta.segments[0], axis: { Vector: [1, 1, 0] }, point: 1 },
    { ...meta.segments[1], axis: "X", point: 0 },
  ];
  return meta;
}

function serve(kind: SessionKind, meta: SessionMeta) {
  stubApi(({ url }) =>
    url.pathname.endsWith("/sessions/s1")
      ? { body: { summary: summary("s1", { kind }), meta } }
      : { status: 404, body: { error: "not_found", message: "no such session" } },
  );
}

function renderResults() {
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SessionResults id="s1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  act(() => setResultsLayout("tabs"));
  fake.analyze.mockReset();
  fake.belts.mockReset();
  fake.vibrations.mockReset();
  fake.select.mockReset();
  fake.select.mockImplementation(fakeSelect);
  fake.prefetch.mockReset();
});

describe("the session results", () => {
  it("axes_renders_the_shaper_view", async () => {
    const a = analysis();
    a.per_chip = [{ ...a.per_chip[0], chip: "adxl345" }];
    a.eligibility.decisions = [decision("adxl345", "Included", [])];
    fake.analyze.mockResolvedValue({
      analysis: a,
      snippets: { perChip: [null] },
    });
    serve("axes", twoAxisMeta());
    renderResults();
    expect(await screen.findByRole("tab", { name: "Axis X" })).toBeTruthy();
    expect(fake.belts).not.toHaveBeenCalled();
  });

  it("axes_shows_the_stored_analysis_without_analysing_until_asked_to", async () => {
    fake.analyze.mockResolvedValue({ analysis: analysis(), snippets: { perChip: [null, null] } });
    const stored = { ...analysis(), core_version: "0.0.1" };
    stubApi(({ url }) => {
      if (url.pathname.endsWith("/sessions/s1")) return { body: { summary: summary("s1"), meta: twoAxisMeta() } };
      const axis = url.pathname.match(/\/sessions\/s1\/analysis\/([XY])$/)?.[1];
      return axis
        ? { body: { axis, analysis: stored, snippets: { worst_case: null, per_chip: [null, null] } } }
        : { status: 404, body: { error: "not_found", message: "no such path" } };
    });
    renderResults();
    expect(await screen.findByText("Analysed by version 0.0.1 when the test ended.")).toBeTruthy();
    expect(await screen.findByRole("img", { name: /^(?!Spectrogram)/ })).toBeTruthy();
    expect(fake.analyze).not.toHaveBeenCalled();
    expect(fake.prefetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Re-analyse" }));
    await waitFor(() => expect(fake.analyze).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Re-analyse" })).toBeNull());
  });

  it("axes_analyses_a_session_without_a_stored_analysis", async () => {
    fake.analyze.mockResolvedValue({ analysis: analysis(), snippets: { perChip: [null, null] } });
    serve("axes", twoAxisMeta());
    renderResults();
    await waitFor(() => expect(fake.analyze).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: "Re-analyse" })).toBeNull();
  });

  it("axes_puts_the_selection_controls_above_the_axis_views", async () => {
    fake.analyze.mockResolvedValue({ analysis: analysis(), snippets: { perChip: [null, null] } });
    serve("axes", twoAxisMeta());
    renderResults();
    const tab = await screen.findByRole("tab", { name: "Axis X" });
    const profile = screen.getByRole("combobox", { name: "Profile" });
    expect(profile.compareDocumentPosition(tab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("axes_enables_export_report_once_both_axes_are_ready", async () => {
    fake.analyze.mockResolvedValue({ analysis: analysis(), snippets: { perChip: [null, null] } });
    serve("axes", twoAxisMeta());
    renderResults();
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("axes_disables_export_report_while_an_axis_is_pending", async () => {
    fake.analyze.mockImplementation((job: { axis: string }) =>
      job.axis === "X"
        ? Promise.resolve({ analysis: analysis(), snippets: { perChip: [null, null] } })
        : new Promise(() => {}),
    );
    serve("axes", twoAxisMeta());
    renderResults();
    await screen.findByRole("tab", { name: "Axis X" });
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });

  it("axes_disables_export_report_when_the_selected_chip_is_unavailable_for_an_axis", async () => {
    const a = analysis();
    fake.analyze.mockResolvedValue({ analysis: a, snippets: { perChip: [null, null] } });
    fake.select.mockResolvedValue({
      profile: "balanced",
      choice: { chip: "ghost" },
      best_y: null,
      axes: [
        { axis: "X", chip: "ghost", pick: null, contributors: [], snippet: null, unavailable: "no_such_chip" },
        {
          axis: "Y",
          chip: "a",
          pick: { name: a.per_chip[0].recommendation!.best.name, freq: a.per_chip[0].recommendation!.best.freq },
          contributors: [],
          snippet: fakeSnippet(a.per_chip[0].recommendation!, "Y"),
          unavailable: null,
        },
      ],
    });
    serve("axes", twoAxisMeta());
    renderResults();
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.focus(button);
    await waitFor(() =>
      expect(
        screen.getAllByText("This chip has no results.").some((el) => el.closest('[data-slot="tooltip-content"]')),
      ).toBe(true),
    );
  });

  it("axes_disables_export_report_when_best_y_finds_no_qualifying_chip", async () => {
    const a = analysis();
    fake.analyze.mockResolvedValue({ analysis: a, snippets: { perChip: [null, null] } });
    fake.select.mockResolvedValue({
      profile: "balanced",
      choice: "best_y",
      best_y: null,
      axes: [
        { axis: "X", chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_qualifying_chip" },
        { axis: "Y", chip: null, pick: null, contributors: [], snippet: null, unavailable: "no_qualifying_chip" },
      ],
    });
    serve("axes", twoAxisMeta());
    renderResults();
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.focus(button);
    await waitFor(() =>
      expect(
        screen
          .getAllByText("No chip has usable X and Y results.")
          .some((el) => el.closest('[data-slot="tooltip-content"]')),
      ).toBe(true),
    );
  });

  it("axes_hides_export_report_when_the_session_has_no_recordings", async () => {
    const meta = twoAxisMeta();
    meta.segments = [];
    serve("axes", meta);
    renderResults();
    expect(await screen.findByText("This session has no recordings to analyse.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Export report/ })).toBeNull();
  });

  it("belts_renders_the_belt_view", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    serve("belts", vectorMeta());
    renderResults();
    expect(await screen.findByRole("img", { name: "Belt overlay of adxl345" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Axis X" })).toBeNull();
    expect(fake.analyze).not.toHaveBeenCalled();
    const button = screen.getByRole("button", { name: /Export report/ }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("belts_history_page_shows_the_similarity_in_a_result_card_at_the_top", async () => {
    fake.belts.mockResolvedValue(beltsComparison());
    serve("belts", vectorMeta());
    renderResults();
    const top = await screen.findByRole("region", { name: "Result" });
    expect((await within(top).findByText("Estimated similarity")).nextElementSibling?.textContent).toBe("87.7%");
    expect(within(top).getByRole("tab", { name: "ADXL345" })).toBeTruthy();
    expect(within(top).getByText("Mechanical health")).toBeTruthy();
  });

  it("belts_history_page_shows_the_chip_tabs_but_no_similarity_without_a_comparison", async () => {
    fake.belts.mockResolvedValue({ ...beltsComparison(), result: null });
    serve("belts", vectorMeta());
    renderResults();
    await screen.findByText("There is no comparison without both belts.");
    const top = screen.getByRole("region", { name: "Result" });
    expect(within(top).getByRole("tab", { name: "ADXL345" })).toBeTruthy();
    expect(within(top).queryByText("Estimated similarity")).toBeNull();
  });

  it("other_renders_the_no_analysis_message_and_lists_the_segments", async () => {
    serve("other", vectorMeta());
    renderResults();
    expect(await screen.findByText("This version has no analysis for these directions.")).toBeTruthy();
    const items = within(screen.getByRole("list", { name: "Segments" })).getAllByRole("listitem");
    expect(items.map((i) => i.textContent)).toEqual([
      "Direction 1,-1 at (10, 20, 30)",
      "Direction 1,1 at point 1",
      "Direction X at (10, 20, 30)",
    ]);
    expect(fake.analyze).not.toHaveBeenCalled();
    expect(fake.belts).not.toHaveBeenCalled();
  });

  it("vibrations_renders_the_vibrations_view", async () => {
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
    fake.vibrations.mockResolvedValue({ per_chip: [], worst_case: null, core_version: "0.0.0" });
    serve("vibrations", meta);
    renderResults();
    expect(await screen.findByRole("tab", { name: "All chips" })).toBeTruthy();
    expect(screen.getByText("End speed")).toBeTruthy();
    expect(fake.analyze).not.toHaveBeenCalled();
    expect(fake.belts).not.toHaveBeenCalled();
  });
});
