import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AnalysisResult } from "@/analysis/protocol";
import type { Analysis } from "@/lib/generated/Analysis";
import type { CopyRequest } from "@/lib/generated/CopyRequest";
import { analysis, candidate, decision, recommendation, spectrogram } from "@/test/fixtures";
import { fakeSelect } from "@/test/selection";
import { renderRoute } from "@/test/render";
import { SAVED_SNIPPET, resultDetail, resultSummary } from "@/test/results";
import { stubApiWithStatus as stubApi } from "@/test/status";
import { setResultsLayout } from "@/lib/resultsLayout";

const fake = vi.hoisted(() => ({
  analyze: vi.fn(),
  spectrogram: vi.fn(),
  forget: vi.fn(),
  prefetch: vi.fn(),
  select: vi.fn(),
}));

const exportReportMock = vi.hoisted(() => vi.fn());

vi.mock("@/analysis/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/analysis/client")>()),
  getAnalysisClient: () => fake,
}));
vi.mock("@/report/exportReport", () => ({ exportReport: exportReportMock }));
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

function fresh(a: Analysis): AnalysisResult {
  return {
    analysis: a,
    snippets: { perChip: [["fresh snippet"], null] },
  };
}

function serve(detail = resultDetail()) {
  return stubApi(({ url, method }) =>
    url.pathname.endsWith("/results/r1/copy") && method === "POST"
      ? { status: 201, body: resultSummary("r2", { label: "copy" }) }
      : url.pathname.endsWith("/results/r1")
        ? { body: detail }
        : { status: 404, body: { error: "not_found", message: "no such result" } },
  );
}

beforeEach(() => {
  act(() => setResultsLayout("tabs"));
  fake.analyze.mockReset();
  fake.spectrogram.mockReset();
  fake.select.mockReset();
  fake.select.mockImplementation(fakeSelect);
  exportReportMock.mockReset();
  exportReportMock.mockResolvedValue(undefined);
});

function pending(_job: unknown, signal?: AbortSignal) {
  return new Promise((_resolve, reject) => {
    signal?.addEventListener("abort", () => reject(new DOMException("cancelled", "AbortError")));
  });
}

describe("the result page", () => {
  it("renders the saved snapshot and snippet without re-running anything first", async () => {
    fake.analyze.mockImplementation(pending);
    serve();
    renderRoute("/results/r1");
    expect((await screen.findAllByText(/shaper_type_x: mzv/)).length).toBeGreaterThan(0);
    expect(screen.getByRole("region", { name: "Recommended input shaper" })).toBeTruthy();
    expect(screen.getByText("after belts")).toBeTruthy();
    expect(screen.queryByText(/same answer/)).toBeNull();
    expect(screen.queryByText("fresh snippet")).toBeNull();
  });

  it("re-analyses from the result route with the saved parameters", async () => {
    fake.analyze.mockImplementation(pending);
    const detail = resultDetail();
    serve(detail);
    renderRoute("/results/r1");
    await waitFor(() => expect(fake.analyze).toHaveBeenCalled());
    const job = fake.analyze.mock.calls[0][0];
    expect(job.sessionId).toBe("result:r1");
    expect(job.resultId).toBe("r1");
    expect(job.params).toEqual(detail.record.fit_params);
    expect(job.overrides).toEqual(detail.record.overrides);
    expect(job.axis).toBe("X");
  });

  it("disables override checkboxes", async () => {
    const detail = resultDetail();
    detail.record.axes[0].analysis.eligibility.decisions = [
      { chip: "b", point: 0, decision: "Excluded", reasons: ["degraded"], dropped: null },
    ];
    fake.analyze.mockImplementation(pending);
    serve(detail);
    renderRoute("/results/r1");
    const box = await screen.findByRole("checkbox", { name: /Include b anyway/ });
    expect(box.hasAttribute("disabled") || box.getAttribute("aria-disabled") === "true").toBe(true);
  });

  it("ResultPage and the live page both pass both axes to the Session panel", async () => {
    const detail = resultDetail();
    detail.record.axes[0].analysis.eligibility.decisions = [decision("adxl345", "Included")];
    const y = analysis();
    y.eligibility.decisions = [decision("adxl345", "Excluded", ["degraded capture health"])];
    detail.record.axes.push({ ...detail.record.axes[0], axis: "Y", analysis: y });
    fake.analyze.mockImplementation(pending);
    serve(detail);
    renderRoute("/results/r1");
    const row = (await screen.findAllByRole("row")).find((r) => within(r).queryByText("adxl345")) as HTMLElement;
    expect(row.textContent).toContain("X Used");
    expect(row.textContent).toContain("Y Left out");
  });

  it("warns when the saved core version differs from the re-analysis", async () => {
    fake.analyze.mockResolvedValue(fresh(analysis()));
    serve(resultDetail({ coreVersion: "0.0.9" }));
    renderRoute("/results/r1");
    expect(await screen.findByText(/saved with core 0\.0\.9/i)).toBeTruthy();
    expect(screen.getByText(/re-analysed with core 0\.1\.0/i)).toBeTruthy();
  });

  it("warns when re-analysis changes the answer", async () => {
    const changed = analysis();
    changed.worst_case = recommendation(candidate("mzv", 48.2, { max_accel: 4200 }));
    fake.analyze.mockResolvedValue(fresh(changed));
    serve();
    renderRoute("/results/r1");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("X All chips: max_accel 4500 -> 4200");
    expect(screen.getAllByText(/shaper_type_x: mzv/).length).toBeGreaterThan(0);
    expect(screen.queryByText("fresh snippet")).toBeNull();
  });

  it("says the data is intact when it matches", async () => {
    fake.analyze.mockResolvedValue(fresh(analysis()));
    serve();
    renderRoute("/results/r1");
    expect(await screen.findByText(/The saved data is intact/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the re-analysis cannot run, and still shows the snapshot", async () => {
    fake.analyze.mockRejectedValue(new Error("sample file is damaged"));
    serve();
    renderRoute("/results/r1");
    expect(await screen.findByText(/sample file is damaged/)).toBeTruthy();
    expect(screen.getAllByText(/shaper_type_x: mzv/).length).toBeGreaterThan(0);
  });

  it("shows the daemon\u2019s error for an unusable result", async () => {
    stubApi(() => ({
      status: 422,
      body: { error: "result_unusable", message: "the manifest does not match" },
    }));
    renderRoute("/results/r1");
    expect(await screen.findByText("the manifest does not match")).toBeTruthy();
    expect(fake.analyze).not.toHaveBeenCalled();
  });

  it("exports the shown selection, including a chosen profile", async () => {
    fake.analyze.mockImplementation(pending);
    serve();
    renderRoute("/results/r1");
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);

    const profileSelect = await screen.findByRole("combobox", { name: "Profile" });
    fireEvent.click(profileSelect);
    fireEvent.keyDown(await screen.findByRole("option", { name: /Performance/ }), { key: "Enter" });
    await screen.findByText("Not saved");

    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportReportMock).toHaveBeenCalledTimes(1));
    const [data] = exportReportMock.mock.calls[0];
    expect(data.picks.some((pick: { context: string }) => pick.context.includes("Performance"))).toBe(true);
    expect(data.explored).toBe(true);
  });

  it("exports the saved selection as not explored when nothing was changed", async () => {
    fake.analyze.mockImplementation(pending);
    serve();
    renderRoute("/results/r1");
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;

    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("menuitem", { name: "PDF document" }));
    await waitFor(() => expect(exportReportMock).toHaveBeenCalledTimes(1));
    const [data] = exportReportMock.mock.calls[0];
    expect(data.explored).toBe(false);
  });

  it("a saved result gets the spectrogram panel and fetches from the result route", async () => {
    const detail = resultDetail();
    const saved = detail.record.axes[0].analysis;
    saved.per_chip = saved.per_chip.map((c, i) => ({ ...c, chip: ["adxl345", "lis2dw ebb36"][i] }));
    fake.analyze.mockImplementation(pending);
    fake.spectrogram.mockResolvedValue(spectrogram());
    serve(detail);
    renderRoute("/results/r1");
    expect(await screen.findByRole("img", { name: /Spectrogram of adxl345/ })).toBeTruthy();
    expect(fake.spectrogram.mock.calls[0][0]).toMatchObject({
      sessionId: "result:r1",
      resultId: "r1",
      axis: "X",
      chip: "adxl345",
    });
  });

  it("switches between the axes of a result", async () => {
    const detail = resultDetail();
    detail.record.axes.push({
      ...detail.record.axes[0],
      axis: "Y",
      snippets: { worst_case: SAVED_SNIPPET.replaceAll("_x", "_y"), per_chip: [["y snippet"], null] },
    });
    fake.analyze.mockImplementation(pending);
    serve(detail);
    renderRoute("/results/r1");
    const tab = await screen.findByRole("tab", { name: "Axis Y" });
    fireEvent.mouseDown(tab);
    fireEvent.click(tab);
    expect((await screen.findAllByText(/shaper_type_y: mzv/)).length).toBeGreaterThan(0);
  });

  describe("side by side", () => {
    afterEach(() => act(() => setResultsLayout("tabs")));

    it("shows both saved axes at once, with one config for both", async () => {
      act(() => setResultsLayout("side-by-side"));
      const detail = resultDetail();
      const y = analysis();
      y.worst_case = recommendation(candidate("ei", 60));
      detail.record.axes.push({
        ...detail.record.axes[0],
        axis: "Y",
        analysis: y,
        snippets: { worst_case: "shaper_type_y: ei\nshaper_freq_y: 60.0\n", per_chip: [["y snippet"], null] },
      });
      fake.analyze.mockImplementation(pending);
      serve(detail);
      renderRoute("/results/r1");
      const panel = await screen.findByRole("region", { name: "Recommended input shaper" });
      expect(screen.getAllByRole("region", { name: "Recommended input shaper" })).toHaveLength(1);
      expect(screen.queryByRole("tab", { name: "Axis Y" })).toBeNull();
      expect(panel.textContent).toContain("mzv at 48.2 Hz");
      expect(panel.textContent).toContain("ei at 60.0 Hz");
      const config = within(panel).getByText(/shaper_type_x: mzv/, { selector: "pre" });
      expect(config.textContent).toContain("shaper_type_y: ei");
    });

    it("keeps the tabs for a result of one axis", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockImplementation(pending);
      serve();
      renderRoute("/results/r1");
      expect(await screen.findByRole("tab", { name: "Axis X" })).toBeTruthy();
    });
  });

  describe("analysis progress", () => {
    it("shows the queue, the download and the analysis in turn", async () => {
      let onProgress: ((p: import("@/analysis/client").AnalysisProgress) => void) | undefined;
      fake.analyze.mockImplementation((_job, _signal, progress) => {
        onProgress = progress;
        return new Promise(() => {});
      });
      serve();
      renderRoute("/results/r1");
      expect(await screen.findByText("Waiting for the previous analysis…")).toBeTruthy();
      expect(screen.queryByRole("progressbar")).toBeNull();

      await act(async () => {
        onProgress?.({ phase: "downloading", loaded: 1048576, total: 4194304 });
      });
      expect(await screen.findByText("Downloading the saved samples…")).toBeTruthy();
      const progress = screen.getByRole("progressbar", { name: "Download progress" });
      expect(progress.getAttribute("aria-valuenow")).toBe("25");
      expect(screen.getByText("1 MiB of 4 MiB")).toBeTruthy();

      await act(async () => {
        onProgress?.({ phase: "analysing" });
      });
      expect(await screen.findByText("Checking the saved data with a fresh analysis…")).toBeTruthy();
      expect(screen.queryByRole("progressbar")).toBeNull();
    });

    it("an unknown total shows an indeterminate bar", async () => {
      let onProgress: ((p: import("@/analysis/client").AnalysisProgress) => void) | undefined;
      fake.analyze.mockImplementation((_job, _signal, progress) => {
        onProgress = progress;
        return new Promise(() => {});
      });
      serve();
      renderRoute("/results/r1");
      expect(await screen.findByText("Waiting for the previous analysis…")).toBeTruthy();
      await act(async () => {
        onProgress?.({ phase: "downloading", loaded: 1048576, total: null });
      });
      expect(await screen.findByText("Downloading the saved samples…")).toBeTruthy();
      expect(screen.getByText("1 MiB")).toBeTruthy();
      const progress = screen.getByRole("progressbar", { name: "Download progress" });
      expect(progress.hasAttribute("aria-valuenow")).toBe(false);
    });
  });
});

describe("a reopened result", () => {
  const chipSelect = () => screen.findByRole("combobox", { name: "Chip" });
  const profileSelect = () => screen.findByRole("combobox", { name: "Profile" });
  async function chooseProfile(name: RegExp) {
    fireEvent.click(await profileSelect());
    fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
  }
  async function chooseChip(name: string | RegExp) {
    fireEvent.click(await chipSelect());
    fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
  }
  const notSaved = () => screen.queryByText("Not saved");
  const saveAsNew = () => screen.queryByRole("button", { name: "Save as new" });

  beforeEach(() => {
    fake.analyze.mockImplementation(pending);
  });

  it("opens on the saved selection without recomputing", async () => {
    serve();
    renderRoute("/results/r1");
    expect((await screen.findAllByText(/shaper_type_x: mzv/)).length).toBeGreaterThan(0);
    expect(within(await profileSelect()).getByText("Balanced")).toBeTruthy();
    expect(within(await chipSelect()).getByText("Combined")).toBeTruthy();
    expect(screen.queryByText(/damping_ratio_x/)).toBeNull();
    expect(notSaved()).toBeNull();
    expect(saveAsNew()).toBeNull();
    expect(fake.select).not.toHaveBeenCalled();
  });

  it("opens on the stored selection of a version 3 record", async () => {
    const detail = resultDetail();
    detail.record.version = 3;
    detail.record.selection = {
      profile: "performance",
      choice: { chip: "a" },
      best_y: null,
      axes: [
        {
          axis: "X",
          chip: "a",
          pick: { name: "mzv", freq: 48.2 },
          contributors: [],
          snippet: "[input_shaper]\nstored: yes\n",
          unavailable: null,
        },
        { axis: "Y", chip: "a", pick: null, contributors: [], snippet: null, unavailable: "no_axis" },
      ],
    };
    serve(detail);
    renderRoute("/results/r1");
    expect((await screen.findAllByText(/stored: yes/)).length).toBeGreaterThan(0);
    expect(within(await profileSelect()).getByText("Performance")).toBeTruthy();
    expect(within(await chipSelect()).getByText("a")).toBeTruthy();
    expect(fake.select).not.toHaveBeenCalled();
  });

  it("disables Export report when the explored chip has no recommendation", async () => {
    serve();
    renderRoute("/results/r1");
    await chooseChip("b");
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.focus(button);
    await waitFor(() =>
      expect(
        screen
          .getAllByText("No recommendation for this axis.")
          .some((el) => el.closest('[data-slot="tooltip-content"]')),
      ).toBe(true),
    );
  });

  it("re-enables Export report once the explored chip has a recommendation", async () => {
    serve();
    renderRoute("/results/r1");
    await chooseChip("a");
    const button = (await screen.findByRole("button", { name: /Export report/ })) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(false));
  });

  it("ResultPage keeps Not saved, Back to saved and Save as new in the panel", async () => {
    serve();
    renderRoute("/results/r1");
    await chooseChip("a");
    const panel = await screen.findByRole("region", { name: "Recommended input shaper" });
    expect(within(panel).getByText("Not saved")).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Back to saved" })).toBeTruthy();
    expect(within(panel).getByRole("button", { name: "Save as new" })).toBeTruthy();
  });

  it("changing a control recomputes on the stored analysis and shows Not saved", async () => {
    const detail = resultDetail();
    serve(detail);
    renderRoute("/results/r1");
    await chooseChip("a");
    expect(await screen.findByText("Not saved")).toBeTruthy();
    expect((await screen.findAllByText(/damping_ratio_x/)).length).toBeGreaterThan(0);
    expect(fake.select).toHaveBeenLastCalledWith(
      expect.objectContaining({
        profile: "balanced",
        choice: { chip: "a" },
        x: detail.record.axes[0].analysis,
        y: null,
      }),
    );
    expect(screen.getByRole("button", { name: "Back to saved" })).toBeTruthy();
    expect(saveAsNew()).toBeTruthy();
  });

  it("returning the controls to the saved choice by hand shows the stored picks again", async () => {
    serve();
    renderRoute("/results/r1");
    await chooseChip("a");
    expect((await screen.findAllByText(/damping_ratio_x/)).length).toBeGreaterThan(0);
    fake.select.mockClear();
    await chooseChip(/^Combined/);
    await waitFor(() => expect(notSaved()).toBeNull());
    expect(screen.queryByText(/damping_ratio_x/)).toBeNull();
    expect(screen.getAllByText(/shaper_type_x: mzv/).length).toBeGreaterThan(0);
    expect(saveAsNew()).toBeNull();
    expect(fake.select).not.toHaveBeenCalled();
  });

  it("Back to saved restores the stored picks and hides the notice", async () => {
    serve();
    renderRoute("/results/r1");
    await chooseChip("a");
    fireEvent.click(await screen.findByRole("button", { name: "Back to saved" }));
    await waitFor(() => expect(notSaved()).toBeNull());
    expect(screen.queryByRole("button", { name: "Back to saved" })).toBeNull();
    expect(screen.queryByText(/damping_ratio_x/)).toBeNull();
    expect(within(await chipSelect()).getByText("Combined")).toBeTruthy();
    expect(saveAsNew()).toBeNull();
  });

  it("the explored choice is not remembered after leaving the page", async () => {
    serve();
    const first = renderRoute("/results/r1");
    await chooseChip("a");
    await screen.findByText("Not saved");
    cleanup();
    first.client.clear();
    renderRoute("/results/r1");
    expect(within(await chipSelect()).getByText("Combined")).toBeTruthy();
    expect(notSaved()).toBeNull();
    expect(Object.keys(window.localStorage).filter((key) => key.includes("selection"))).toEqual([]);
  });

  it("a version 2 result opens as Balanced with Combined and can be explored", async () => {
    const detail = resultDetail();
    detail.record.version = 2;
    serve(detail);
    renderRoute("/results/r1");
    expect((await screen.findAllByText(/shaper_type_x: mzv/)).length).toBeGreaterThan(0);
    expect(within(await profileSelect()).getByText("Balanced")).toBeTruthy();
    expect(within(await chipSelect()).getByText("Combined")).toBeTruthy();
    expect(fake.select).not.toHaveBeenCalled();
    await chooseProfile(/Performance/);
    expect(await screen.findByText("Not saved")).toBeTruthy();
    expect(fake.select).toHaveBeenLastCalledWith(expect.objectContaining({ profile: "performance" }));
  });

  describe("Save as new", () => {
    it("is offered only when the choice differs", async () => {
      serve();
      renderRoute("/results/r1");
      await chipSelect();
      expect(saveAsNew()).toBeNull();
      await chooseChip("a");
      expect(await screen.findByRole("button", { name: "Save as new" })).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Back to saved" }));
      await waitFor(() => expect(saveAsNew()).toBeNull());
    });

    it("is disabled while the explored selection is pending", async () => {
      fake.select.mockImplementation(() => new Promise(() => {}));
      serve();
      renderRoute("/results/r1");
      await chooseChip("a");
      const button = (await screen.findByRole("button", { name: "Save as new" })) as HTMLButtonElement;
      expect(button.disabled).toBe(true);
    });

    it("posts the label and selection", async () => {
      const calls = serve();
      renderRoute("/results/r1");
      await chooseChip("a");
      const button = (await screen.findByRole("button", { name: "Save as new" })) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      expect(name.value).toBe("after belts");
      fireEvent.change(name, { target: { value: "chip a" } });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      expect(await screen.findByText("Saved as chip a")).toBeTruthy();
      const post = calls.find((c) => c.method === "POST")!;
      expect(post.url.pathname).toMatch(/\/results\/r1\/copy$/);
      const expected: CopyRequest = {
        label: "chip a",
        selection: await fakeSelect({
          profile: "balanced",
          choice: { chip: "a" },
          x: resultDetail().record.axes[0].analysis,
          y: null,
        }),
      };
      expect(JSON.parse(post.body as string)).toEqual(expected);
      expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
    });

    it("never replaces the original", async () => {
      const calls = serve();
      renderRoute("/results/r1");
      await chooseChip("a");
      const button = (await screen.findByRole("button", { name: "Save as new" })) as HTMLButtonElement;
      await waitFor(() => expect(button.disabled).toBe(false));
      fireEvent.click(button);
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));
      await screen.findByText(/Saved as/);
      expect(
        calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.url.pathname.replace(/^.*\/api/, "")}`),
      ).toEqual(["POST /results/r1/copy"]);
      expect(screen.getByText("Not saved")).toBeTruthy();
    });
  });
});
