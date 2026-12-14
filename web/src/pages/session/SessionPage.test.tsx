import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AnalysisResult } from "@/analysis/protocol";
import { chipLabel } from "@/lib/format";
import type { Analysis } from "@/lib/generated/Analysis";
import type { SaveRequest } from "@/lib/generated/SaveRequest";
import { analysis, decision, recommendation, spectrogram, twoAxisMeta } from "@/test/fixtures";
import { setDefaultProfile } from "./selectionStore";
import { fakeSelect } from "@/test/selection";
import { stubApiWithStatus as stubApi } from "@/test/status";
import { renderRoute } from "@/test/render";
import { summary } from "@/test/summaries";
import { setResultsLayout } from "@/lib/resultsLayout";

const fake = vi.hoisted(() => ({
  analyze: vi.fn(),
  spectrogram: vi.fn(),
  forget: vi.fn(),
  prefetch: vi.fn(),
  select: vi.fn(),
}));
/** Both axes are analysed, so a test that counts analyses looks at one axis. */
const callsFor = (axis: string) => fake.analyze.mock.calls.filter((c) => c[0].axis === axis);

vi.mock("@/analysis/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/analysis/client")>()),
  getAnalysisClient: () => fake,
}));
vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label, option }: { label: string; option: { yAxis?: { max?: number } | { max?: number }[] } }) => {
    const left = Array.isArray(option.yAxis) ? option.yAxis[0] : option.yAxis;
    return <div role="img" aria-label={label} data-ymax={left?.max} />;
  },
}));

const SNIPPET = "[input_shaper]\nshaper_type_x: mzv\nshaper_freq_x: 48.2\ndamping_ratio_x: 0.1\n";

/** `perChip` holds the snippet of each chip's recommended shaper, which every candidate row repeats. */
function result(a: Analysis, perChip: (string | null)[]): AnalysisResult {
  return {
    analysis: a,
    snippets: {
      perChip: perChip.map((snippet, i) =>
        snippet === null ? null : (a.per_chip[i]?.recommendation?.all.map(() => snippet) ?? [snippet]),
      ),
    },
  };
}

function serve(meta = twoAxisMeta()) {
  return stubApi(({ url }) =>
    url.pathname.endsWith("/sessions/s1")
      ? { body: { summary: summary("s1"), meta } }
      : { status: 404, body: { error: "not_found", message: "no such session" } },
  );
}

/** A chip tab's name, with the note that its data supplies the recommendation when it does. */
const chipTabName = (label: string) => new RegExp(`^(Supplies the recommendation\\s*)?${label}$`);

async function chipCard(name: string) {
  fireEvent.click(await screen.findByRole("tab", { name: chipTabName(chipLabel(name)) }));
  return screen.findByRole("region", { name: `Chip ${name}` });
}

function clipboard(value: unknown) {
  Object.defineProperty(navigator, "clipboard", { value, configurable: true });
}

beforeEach(() => {
  act(() => setResultsLayout("tabs"));
  fake.analyze.mockReset();
  fake.spectrogram.mockReset();
  fake.select.mockReset();
  fake.select.mockImplementation(fakeSelect);
});
afterEach(() => {
  clipboard(undefined);
  act(() => setDefaultProfile("balanced"));
  window.localStorage.clear();
});

const profileSelect = () => screen.findByRole("combobox", { name: "Profile" });
const chipSelect = () => screen.findByRole("combobox", { name: "Chip" });

async function chooseChip(name: string) {
  fireEvent.click(await chipSelect());
  fireEvent.keyDown(await screen.findByRole("option", { name }), { key: "Enter" });
}

async function openSaveDialog() {
  const button = (await screen.findByRole("button", { name: "Save" })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

describe("the session view", () => {
  function serveNamed(name: string | null) {
    stubApi(({ url }) =>
      url.pathname.endsWith("/sessions/s1")
        ? { body: { summary: summary("s1", { name }), meta: twoAxisMeta() } }
        : { status: 404, body: { error: "not_found", message: "no such session" } },
    );
  }

  it("a_named_session_has_the_name_as_its_title_and_the_id_beneath", async () => {
    serveNamed("After belt swap");
    renderRoute("/sessions/s1");
    const title = await screen.findByRole("heading", { level: 1, name: "After belt swap" });
    expect(title.className).not.toContain("font-mono");
    const id = title.parentElement?.nextElementSibling;
    expect(id?.textContent).toBe("s1");
    expect(id?.className).toContain("font-mono");
  });

  it("an_unnamed_session_keeps_the_id_as_its_mono_title", async () => {
    serveNamed(null);
    renderRoute("/sessions/s1");
    const title = await screen.findByRole("heading", { level: 1, name: "s1" });
    expect(title.className).toContain("font-mono");
    expect(title.parentElement?.nextElementSibling?.tagName).not.toBe("P");
  });

  it("covers AE3: an imported session shows a copyable snippet", async () => {
    const a = analysis();
    a.per_chip = [{ ...a.per_chip[0], chip: "adxl345" }];
    a.eligibility.decisions = [decision("adxl345", "Included", [])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET]));
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    serve();
    renderRoute("/sessions/s1");
    expect((await screen.findAllByText(/shaper_type_x: mzv/)).length).toBeGreaterThan(0);
    const worst = screen.getByRole("region", { name: "Recommended input shaper" });
    fireEvent.click(await within(worst).findByRole("button", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringContaining("shaper_type_y: mzv")));
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^\[input_shaper\]\nshaper_type_x: mzv/));
    expect(await screen.findByText("Copied")).toBeTruthy();
  });

  it.each([
    ["no clipboard", undefined],
    ["a rejecting clipboard", { writeText: () => Promise.reject(new Error("denied")) }],
  ])("says the copy failed and keeps the text on screen with %s", async (_name, value) => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    clipboard(value);
    serve();
    renderRoute("/sessions/s1");
    const worst = await screen.findByRole("region", { name: "Recommended input shaper" });
    fireEvent.click(await within(worst).findByRole("button", { name: "Copy" }));
    expect(await screen.findByText(/Copy failed/)).toBeTruthy();
    expect(worst.textContent).toContain("shaper_type_x: mzv");
  });

  it("covers AE4: a degraded chip is drawn, has no recommendation, and the worst case comes from the other chip", async () => {
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Excluded", ["degraded capture health"])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const degraded = await chipCard("b");
    expect(degraded.textContent).toContain("No recommendation for this chip: degraded capture health");
    expect(degraded.querySelector('[role="img"]')).toBeTruthy();
    expect(screen.getByRole("region", { name: "Recommended input shaper" }).textContent).toContain("mzv at 48.2 Hz");
  });

  it("renders nothing when all data is good", async () => {
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Included")];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await chipCard("a");
    expect(screen.queryByRole("group", { name: /Data quality/ })).toBeNull();
    expect(screen.queryByText(/Good data/)).toBeNull();
  });

  it("shows only the chips that need attention", async () => {
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Excluded", ["degraded capture health"])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const block = await screen.findByRole("group", { name: /Data quality/ });
    expect(block.textContent).toContain("b: Left out");
    expect(block.textContent).not.toContain("a:");
    expect(block.textContent).not.toContain("Good data");
  });

  it("passes both axes to the Session panel of the live page", async () => {
    const a = analysis();
    a.eligibility.decisions = [
      decision("adxl345", "Included"),
      decision("lis2dw ebb36", "Excluded", ["degraded capture health"]),
    ];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("columnheader", { name: "Used in" });
    await waitFor(() => {
      const row = screen.getAllByRole("row").find((r) => r.textContent?.includes("lis2dw ebb36"));
      expect(row?.textContent).toContain("X Left out");
      expect(row?.textContent).toContain("Y Left out");
    });
  });

  it("shows the spectrogram panel under the chip panel with its map, hides it on All chips and makes each chip its own map", async () => {
    const a = analysis();
    a.per_chip = [
      { ...a.per_chip[0], chip: "adxl345" },
      { ...a.per_chip[1], chip: "lis2dw ebb36" },
    ];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    fake.spectrogram.mockResolvedValue(spectrogram());
    serve();
    renderRoute("/sessions/s1");
    const chip = await chipCard("adxl345");
    const panel = await screen.findByRole("region", { name: "Spectrogram" });
    expect(chip.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(await within(panel).findByRole("img", { name: "Spectrogram of adxl345" })).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: chipTabName("LIS2DW EBB36") }));
    const other = await screen.findByRole("region", { name: "Spectrogram" });
    expect(await within(other).findByRole("img", { name: "Spectrogram of lis2dw ebb36" })).toBeTruthy();
    expect(fake.spectrogram.mock.calls.map((c) => c[0].chip)).toEqual(["adxl345", "lis2dw ebb36"]);

    fireEvent.click(screen.getByRole("tab", { name: "All chips" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "Spectrogram" })).toBeNull());
  });

  it("sets the chart scale in a dialog next to the expand button and restores auto from it", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const card = await chipCard("a");
    const chart = () => card.querySelector('[role="img"]') as HTMLElement;
    expect(Number(chart().dataset.ymax)).toBeCloseTo(5.25, 6);
    const scale = within(card).getByRole("button", { name: "Set the chart scale" });
    const expand = within(card).getByRole("button", { name: "Expand the chart and table" });
    expect(scale.compareDocumentPosition(expand) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(scale);
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("Maximum") as HTMLInputElement;
    expect(input.type).toBe("number");
    fireEvent.change(input, { target: { value: "-5" } });
    expect((within(dialog).getByRole("button", { name: "Apply" }) as HTMLButtonElement).disabled).toBe(true);
    expect(within(dialog).getByText(/positive number/)).toBeTruthy();
    fireEvent.change(input, { target: { value: "10" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(chart().dataset.ymax).toBe("10");

    fireEvent.click(scale);
    const again = await screen.findByRole("dialog");
    expect((within(again).getByLabelText("Maximum") as HTMLInputElement).value).toBe("10");
    fireEvent.click(within(again).getByRole("button", { name: "Restore auto" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(Number(chart().dataset.ymax)).toBeCloseTo(5.25, 6);
  });

  it("explains the scale and expand buttons in a tooltip", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const card = await chipCard("a");
    fireEvent.focus(within(card).getByRole("button", { name: "Set the chart scale" }));
    expect(await screen.findByText(/Set where the vibration axis ends/)).toBeTruthy();
    fireEvent.blur(within(card).getByRole("button", { name: "Set the chart scale" }));
    fireEvent.focus(within(card).getByRole("button", { name: "Expand the chart and table" }));
    expect(await screen.findByText(/Open the chart and table in a larger view/)).toBeTruthy();
  });

  it("explains the header's download button in a tooltip", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    fireEvent.focus(await screen.findByRole("button", { name: "Download" }));
    expect(await screen.findByText("Download session")).toBeTruthy();
  });

  it("offers the chart scale for a chip that has no recommendation to expand", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const degraded = await chipCard("b");
    expect(within(degraded).getByRole("button", { name: "Set the chart scale" })).toBeTruthy();
    expect(within(degraded).queryByRole("button", { name: "Expand the chart and table" })).toBeNull();
  });

  it("lets the user include an excluded chip, and analyses again with it named", async () => {
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Excluded", ["degraded capture health"])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const box = await screen.findByRole("checkbox", { name: /Include b anyway/ });
    expect(box.closest("li")?.textContent).toContain("The capture looks unreliable");
    expect(box.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByRole("checkbox", { name: /Include a anyway/ })).toBeNull();
    expect(callsFor("X")[0][0].overrides).toEqual([]);
    fireEvent.click(box);
    await waitFor(() => expect(callsFor("X")).toHaveLength(2));
    expect(callsFor("X")[1][0].overrides).toEqual(["b"]);
  });

  it("shows a chip that was included by override as checked", async () => {
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Overridden", ["degraded capture health"])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    const box = await screen.findByRole("checkbox", { name: /Include b anyway/ });
    expect(box.getAttribute("aria-checked")).toBe("true");
  });

  it("explains an axis without any eligible dataset and shows no snippet", async () => {
    const a = analysis();
    a.worst_case = null;
    a.per_chip = a.per_chip.map((c) => ({ ...c, recommendation: null }));
    a.eligibility.decisions = [
      decision("a", "Excluded", ["degraded capture health"]),
      decision("b", "Excluded", ["incomplete coverage: tail"]),
    ];
    fake.analyze.mockResolvedValue(result(a, [null, null]));
    serve();
    renderRoute("/sessions/s1");
    expect((await screen.findAllByText(/No recommendation for this axis/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/The capture is incomplete: tail/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/shaper_type_x/)).toBeNull();
  });

  it("covers AE1: a dropped recording is a warning and the other chip\u2019s results stay", async () => {
    const a = analysis();
    a.eligibility.decisions = [
      decision("a", "Included"),
      decision("b", "Included", [], "timestamps are not finite and strictly increasing"),
    ];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const panel = await screen.findByRole("group", { name: /Data quality/ });
    expect(panel.textContent).toContain("Could not be analysed: timestamps are not finite and strictly increasing");
    expect((await chipCard("b")).textContent).toContain(
      "No recommendation for this chip: timestamps are not finite and strictly increasing",
    );
    expect(screen.getByRole("region", { name: "Recommended input shaper" })).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Include b anyway/ })).toBeNull();
  });

  it("covers AE2: when the only eligible recording is dropped the axis has no recommendation and says why", async () => {
    const a = analysis();
    a.worst_case = null;
    a.summed = null;
    a.per_chip = a.per_chip.map((c) => ({ ...c, recommendation: null }));
    a.eligibility.decisions = [
      decision("a", "Included", [], "too few samples: have 0, need more than 1"),
      decision("b", "Excluded", ["degraded capture health"]),
    ];
    fake.analyze.mockResolvedValue(result(a, [null, null]));
    serve();
    renderRoute("/sessions/s1");
    expect((await screen.findAllByText(/No recommendation for this axis/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/too few samples: have 0/).length).toBeGreaterThan(0);
    expect((await chipCard("b")).querySelector('[role="img"]')).toBeTruthy();
  });

  it("covers AE6: an undersampled chip can be included anyway", async () => {
    const reason =
      "samples arrive at 395 Hz, under half the 1600 Hz Klipper configures; check that the chip's MCU runs current firmware";
    const a = analysis();
    a.eligibility.decisions = [decision("a", "Included"), decision("b", "Excluded", [reason])];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const box = await screen.findByRole("checkbox", { name: /Include b anyway/ });
    expect(screen.getByRole("group", { name: /Data quality/ }).textContent).toContain("395 Hz");
    fireEvent.click(box);
    await waitFor(() => expect(callsFor("X")).toHaveLength(2));
    expect(callsFor("X")[1][0].overrides).toEqual(["b"]);
  });

  it("keeps the override box checked for an overridden chip that was dropped, and unticking removes it", async () => {
    const excluded = analysis();
    excluded.eligibility.decisions = [
      decision("a", "Included"),
      decision("b", "Excluded", ["degraded capture health"]),
    ];
    const dropped = analysis();
    dropped.eligibility.decisions = [
      decision("a", "Included"),
      decision("b", "Overridden", ["degraded capture health"], "flat signal: no vibration power to analyse"),
    ];
    fake.analyze.mockImplementation(async (job: { overrides: string[] }) =>
      result(job.overrides.includes("b") ? dropped : excluded, [SNIPPET, null]),
    );
    serve();
    renderRoute("/sessions/s1");
    fireEvent.click(await screen.findByRole("checkbox", { name: /Include b anyway/ }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: /Data quality/ }).textContent).toContain(
        "Could not be analysed: flat signal",
      ),
    );
    expect((await chipCard("b")).textContent).toContain(
      "No recommendation for this chip: flat signal: no vibration power to analyse",
    );
    const box = screen.getByRole("checkbox", { name: /Include b anyway/ });
    expect(box.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(box);
    // Back to the earlier key, whose result is cached, so there is no new analysis to wait for.
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: /Include b anyway/ }).getAttribute("aria-checked")).toBe("false"),
    );
  });

  it("judges the data on this axis, not the chip\u2019s health over the whole test", async () => {
    const a = analysis();
    a.per_chip = [{ ...a.per_chip[0], chip: "adxl345", health: "Ok" }];
    a.eligibility.decisions = [decision("adxl345", "Included")];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET]));
    const meta = twoAxisMeta();
    meta.chips = meta.chips.map((c) => ({ ...c, health: "Degraded" }));
    serve(meta);
    renderRoute("/sessions/s1");
    await chipCard("adxl345");
    expect(screen.queryByRole("group", { name: /Data quality/ })).toBeNull();
    expect(screen.queryByText(/Left out/)).toBeNull();
  });

  it("shows one chip at a time, with a tab for each chip", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    const first = await screen.findByRole("region", { name: "Chip a" });
    expect(first).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Chip b" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: chipTabName("B") }));
    expect(await screen.findByRole("region", { name: "Chip b" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Chip a" })).toBeNull();
  });

  it("shows the tab even for a single chip, so the page looks the same", async () => {
    const a = analysis();
    a.per_chip = [{ ...a.per_chip[0], chip: "adxl345" }];
    a.eligibility.decisions = [decision("adxl345", "Included")];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("region", { name: "Chip adxl345" });
    expect(screen.getByRole("tab", { name: chipTabName("ADXL345") })).toBeTruthy();
  });

  it("expands the chart and table in a dialog and closes it again", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    const card = await screen.findByRole("region", { name: "Chip a" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Expand the chart and table" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Resonance and shapers: a/)).toBeTruthy();
    expect(within(dialog).getByRole("img", { name: /PSD of a/ })).toBeTruthy();
    expect(within(dialog).getAllByRole("row").length).toBeGreaterThan(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("has an All chips tab, last, when there are several chips, and it explains what it shows", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    const tabs = await screen.findAllByRole("tab", { name: /^(Supplies the recommendation\s*)?(A|B)$|^All chips$/ });
    expect(tabs.map((t) => t.textContent?.replace(/^Supplies the recommendation\s*/, ""))).toEqual([
      "A",
      "B",
      "All chips",
    ]);
    fireEvent.click(tabs[2]);
    const all = await screen.findByRole("region", { name: "All chips" });
    expect(all.textContent).toContain("adds the chips together");
    expect(all.textContent).toContain("only for looking");
    expect(screen.queryByRole("region", { name: "Chip a" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: chipTabName("A") }));
    expect(await screen.findByRole("region", { name: "Chip a" })).toBeTruthy();
  });

  it("has no All chips tab for a single chip", async () => {
    const a = analysis();
    a.per_chip = [{ ...a.per_chip[0], chip: "adxl345" }];
    a.eligibility.decisions = [decision("adxl345", "Included")];
    fake.analyze.mockResolvedValue(result(a, [SNIPPET]));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("region", { name: "Chip adxl345" });
    expect(screen.queryByRole("tab", { name: "All chips" })).toBeNull();
  });

  it("analyses with the printer's recorded corner velocity and an estimated damping ratio, until the user applies others", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
    const meta = twoAxisMeta();
    meta.printer = {
      name: null,
      klipper_version: null,
      mcu_firmware: [],
      square_corner_velocity: 8,
      damping_ratio_x: 0.12,
      damping_ratio_y: null,
    };
    serve(meta);
    renderRoute("/sessions/s1");
    await screen.findByRole("region", { name: "Recommended input shaper" });
    expect(callsFor("X")[0][0].params).toMatchObject({ scv: 8, damping_ratio: null });
    fireEvent.change(screen.getByLabelText(/Square corner velocity/), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(fake.analyze.mock.calls.at(-1)?.[0].params).toMatchObject({ scv: 3 }));
  });

  it("shows an analysis error while the metadata stays visible", async () => {
    fake.analyze.mockImplementation(() => Promise.reject(new Error("c0-s0.zst holds 999 samples, metadata says 1000")));
    serve();
    renderRoute("/sessions/s1");
    expect(await screen.findByText(/c0-s0.zst holds 999 samples, metadata says 1000/)).toBeTruthy();
    expect(screen.getByRole("region", { name: "Session details" })).toBeTruthy();
  });

  it("shows only the axes the session recorded", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    const meta = twoAxisMeta();
    meta.segments = meta.segments.filter((s) => s.axis === "X");
    serve(meta);
    renderRoute("/sessions/s1");
    await screen.findByRole("tab", { name: "Axis X" });
    expect(screen.queryByRole("tab", { name: "Axis Y" })).toBeNull();
  });

  it("analyses both axes at once, so a tab switch needs no wait", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("tab", { name: "Axis Y" });
    await waitFor(() => expect(fake.analyze.mock.calls.map((c) => c[0].axis)).toEqual(["X", "Y"]));
  });

  it("re-runs with the fit settings that are applied", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("region", { name: "Recommended input shaper" });
    fireEvent.change(screen.getByLabelText(/Maximum corner rounding/), { target: { value: "0.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(callsFor("X")).toHaveLength(2));
    expect(callsFor("X")[1][0].params.max_smoothing).toBe(0.1);
  });

  it("shows how far and with what version the session was analysed in its details, and no list of shapers", async () => {
    const a = analysis();
    a.worst_case = recommendation();
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const details = await screen.findByRole("region", { name: "Session details" });
    await waitFor(() => expect(details.textContent).toContain("Analysis version"));
    expect(details.textContent).toContain("0.1.0");
    expect(details.textContent).not.toContain("Shapers Tried");
    expect(details.textContent).toContain("200 Hz");
    expect(screen.queryByText(/Analysed with core/)).toBeNull();
  });

  it("shows the daemon\u2019s message when the session cannot be loaded", async () => {
    serve();
    renderRoute("/sessions/other");
    expect(await screen.findByText("no such session")).toBeTruthy();
    expect(fake.analyze).not.toHaveBeenCalled();
  });

  it("saves both axes with the label, the worker\u2019s core version and the session\u2019s created_at", async () => {
    const a = analysis();
    a.core_version = "9.9.9";
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    const meta = twoAxisMeta();
    const calls = stubApi(({ url, method }) => {
      if (method === "POST" && url.pathname.endsWith("/sessions/s1/results")) {
        return { status: 201, body: { id: "r-1" } };
      }
      return url.pathname.endsWith("/sessions/s1")
        ? { body: { summary: summary("s1"), meta } }
        : { status: 404, body: { error: "not_found", message: "no such session" } };
    });
    renderRoute("/sessions/s1");
    await openSaveDialog();
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "after belts" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved as after belts")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    const expected: SaveRequest = {
      label: "after belts",
      core_version: "9.9.9",
      session_created_at: meta.created_at,
      fit_params: callsFor("X")[0][0].params,
      overrides: [],
      axes: (["X", "Y"] as const).map((axis) => ({
        axis,
        analysis: a,
        snippets: { worst_case: null, per_chip: result(a, [SNIPPET, null]).snippets.perChip },
      })),
      selection: await fakeSelect({ profile: "balanced", choice: "combined", x: a, y: a }),
    };
    expect(JSON.parse(post.body as string)).toEqual(expected);
  });

  it("Rethonance opens on Best Y", async () => {
    act(() => setDefaultProfile("rethonance"));
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await waitFor(async () => expect(within(await chipSelect()).getByText("Best Y (a)")).toBeTruthy());
    expect(within(await profileSelect()).getByText("Rethonance")).toBeTruthy();
    await waitFor(() => expect(fake.select).toHaveBeenCalledWith(expect.objectContaining({ choice: "best_y" })));
  });

  it("the choice is remembered when the session is reopened", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    const first = renderRoute("/sessions/s1");
    await chooseChip("b");
    await waitFor(() => expect(within(screen.getByRole("combobox", { name: "Chip" })).getByText("b")).toBeTruthy());
    cleanup();
    first.client.clear();
    renderRoute("/sessions/s1");
    const select = await chipSelect();
    await waitFor(() => expect(within(select).getByText("b")).toBeTruthy());
    await waitFor(() =>
      expect(fake.select).toHaveBeenLastCalledWith(expect.objectContaining({ choice: { chip: "b" } })),
    );
  });

  it("shows the chosen chip's recommendation for each axis, and none for a chip without one", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    await chooseChip("b");
    expect(await screen.findAllByText("No recommendation for this axis.")).toHaveLength(2);
  });

  it("saving sends the selection and its picks", async () => {
    const a = analysis();
    fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
    act(() => setDefaultProfile("performance"));
    const calls = stubApi(({ url, method }) => {
      if (method === "POST" && url.pathname.endsWith("/sessions/s1/results")) {
        return { status: 201, body: { id: "r-1" } };
      }
      return url.pathname.endsWith("/sessions/s1")
        ? { body: { summary: summary("s1"), meta: twoAxisMeta() } }
        : { status: 404, body: { error: "not_found", message: "no such session" } };
    });
    renderRoute("/sessions/s1");
    await openSaveDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved as r-1")).toBeTruthy();
    const body = JSON.parse(calls.find((c) => c.method === "POST")!.body as string) as SaveRequest;
    expect(body.selection?.profile).toBe("performance");
    expect(body.selection?.choice).toBe("combined");
    expect(body.selection?.axes.map((x) => [x.axis, x.pick])).toEqual([
      ["X", { name: "mzv", freq: 48.2 }],
      ["Y", { name: "mzv", freq: 48.2 }],
    ]);
    expect(body.axes.every((x) => x.snippets.worst_case === null)).toBe(true);
  });

  it("save is disabled while the selection is pending", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    fake.select.mockImplementation(() => new Promise(() => {}));
    serve();
    renderRoute("/sessions/s1");
    await screen.findByRole("combobox", { name: "Chip" });
    await waitFor(() => expect(fake.select).toHaveBeenCalled());
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("save is disabled and the card says so when the selection cannot be computed", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    fake.select.mockRejectedValue(new Error("worker failed"));
    serve();
    renderRoute("/sessions/s1");
    expect((await screen.findAllByText("Could not compute the recommendation.")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Choosing the recommendation…")).toBeNull();
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("tells why Save is disabled when the selection could not be computed", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    fake.select.mockRejectedValue(new Error("worker failed"));
    serve();
    renderRoute("/sessions/s1");
    await screen.findAllByText("Could not compute the recommendation.");
    fireEvent.focus(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The recommendation could not be computed.")).toBeTruthy();
    expect(screen.queryByText("The analysis is not ready.")).toBeNull();
  });

  it("save stays disabled after a fit change until the selection for the new analyses arrives", async () => {
    fake.analyze
      .mockResolvedValueOnce(result(analysis(), [SNIPPET, null]))
      .mockResolvedValueOnce(result(analysis(), [SNIPPET, null]))
      .mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const save = await screen.findByRole("button", { name: "Save" });
    await waitFor(() => expect((save as HTMLButtonElement).disabled).toBe(false));
    let release: (value: Awaited<ReturnType<typeof fakeSelect>>) => void = () => {};
    fake.select.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    fireEvent.change(screen.getByLabelText(/Maximum corner rounding/), { target: { value: "0.1" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(callsFor("X")).toHaveLength(2));
    await waitFor(() => expect(fake.select).toHaveBeenCalled());
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByText("No recommendation for this axis.")).toBeNull();
    const next = await fakeSelect(fake.select.mock.calls.at(-1)![0]);
    act(() => release(next));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("shows the X recommendation while Y is still analysing", async () => {
    fake.analyze.mockImplementation((job: { axis: string }) =>
      job.axis === "Y" ? new Promise(() => {}) : Promise.resolve(result(analysis(), [SNIPPET, null])),
    );
    serve();
    renderRoute("/sessions/s1");
    expect(await screen.findByText("mzv at 48.2 Hz")).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Axis Y" })).getByRole("status").textContent).toBe(
      "Choosing the recommendation…",
    );
    expect(screen.queryByText("This session has no results for this axis.")).toBeNull();
    expect(fake.select).toHaveBeenCalledWith(expect.objectContaining({ y: null }));
  });

  it("save stays disabled until both axes are done", async () => {
    let releaseY: (value: AnalysisResult) => void = () => {};
    fake.analyze.mockImplementation((job: { axis: string }) =>
      job.axis === "Y"
        ? new Promise((resolve) => (releaseY = resolve))
        : Promise.resolve(result(analysis(), [SNIPPET, null])),
    );
    serve();
    renderRoute("/sessions/s1");
    await screen.findByText("mzv at 48.2 Hz");
    await waitFor(() => expect(fake.select).toHaveBeenCalled());
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => releaseY(result(analysis(), [SNIPPET, null])));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("Best Y says no chip has usable X and Y results for a session with one axis", async () => {
    act(() => setDefaultProfile("rethonance"));
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    const meta = twoAxisMeta();
    meta.segments = meta.segments.filter((s) => s.axis === "X");
    serve(meta);
    renderRoute("/sessions/s1");
    expect(await screen.findByText("No chip has usable X and Y results.")).toBeTruthy();
    expect(fake.select).toHaveBeenCalledWith(expect.objectContaining({ y: null }));
  });

  it("saves the axis that was analysed when the other one failed, and says so", async () => {
    const a = analysis();
    fake.analyze.mockImplementation(async (job: { axis: string }) => {
      if (job.axis === "Y") throw new Error("c1-s1.zst holds 1 sample");
      return result(a, [SNIPPET, null]);
    });
    const calls = stubApi(({ url, method }) => {
      if (method === "POST" && url.pathname.endsWith("/sessions/s1/results")) {
        return { status: 201, body: { id: "r-1" } };
      }
      return url.pathname.endsWith("/sessions/s1")
        ? { body: { summary: summary("s1"), meta: twoAxisMeta() } }
        : { status: 404, body: { error: "not_found", message: "no such session" } };
    });
    renderRoute("/sessions/s1");
    await openSaveDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved as r-1")).toBeTruthy();
    const post = calls.find((c) => c.method === "POST")!;
    expect((JSON.parse(post.body as string) as SaveRequest).axes.map((x) => x.axis)).toEqual(["X"]);
  });

  it("shows the daemon\u2019s refusal when the session changed", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    stubApi(({ url, method }) => {
      if (method === "POST") {
        return {
          status: 409,
          body: { error: "session_changed", message: "the session changed since it was analysed" },
        };
      }
      return url.pathname.endsWith("/sessions/s1")
        ? { body: { summary: summary("s1"), meta: twoAxisMeta() } }
        : { status: 404, body: { error: "not_found", message: "no such session" } };
    });
    renderRoute("/sessions/s1");
    await openSaveDialog();
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    const alert = await screen.findByText("the session changed since it was analysed");
    expect(alert.closest('[role="alert"]')).toBeTruthy();
  });

  describe("saving a result", () => {
    function serveSave(saves: number[]) {
      stubApi(({ url, method }) => {
        if (method === "POST" && url.pathname.endsWith("/sessions/s1/results")) {
          const status = saves.shift() ?? 201;
          return status === 201
            ? { status, body: { id: "r-1" } }
            : { status, body: { error: "internal", message: "disk is full" } };
        }
        return url.pathname.endsWith("/sessions/s1")
          ? { body: { summary: summary("s1"), meta: twoAxisMeta() } }
          : { status: 404, body: { error: "not_found", message: "no such session" } };
      });
    }
    // The button on the page, or the one in the dialog while it is open (the page is then inert).
    const saveButton = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

    async function saveOnce() {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serveSave([]);
      renderRoute("/sessions/s1");
      await save();
    }

    async function save() {
      await openSaveDialog();
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));
      expect((await screen.findAllByText("Saved as r-1")).length).toBeGreaterThan(0);
      await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
      expect(saveButton().disabled).toBe(true);
    }

    it("asks for a name in a dialog and disables Save after a successful save", async () => {
      await saveOnce();
    });

    it("closes the dialog on Cancel without saving", async () => {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      const calls = stubApi(({ url }) =>
        url.pathname.endsWith("/sessions/s1")
          ? { body: { summary: summary("s1"), meta: twoAxisMeta() } }
          : { status: 404, body: { error: "not_found", message: "no" } },
      );
      renderRoute("/sessions/s1");
      await openSaveDialog();
      fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByLabelText("Name")).toBeNull());
      expect(calls.some((c) => c.method === "POST")).toBe(false);
    });

    it("re-enables Save when the fit params change", async () => {
      await saveOnce();
      fireEvent.change(screen.getByLabelText(/Maximum corner rounding/), { target: { value: "0.1" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await waitFor(() => expect(callsFor("X")).toHaveLength(2));
      await waitFor(() => expect(saveButton().disabled).toBe(false));
    });

    it("re-enables Save when the overrides change, but not when only the tab does, since both axes are saved", async () => {
      const a = analysis();
      a.eligibility.decisions = [decision("a", "Included"), decision("b", "Excluded", ["degraded capture health"])];
      fake.analyze.mockResolvedValue(result(a, [SNIPPET, null]));
      serveSave([]);
      renderRoute("/sessions/s1");
      await save();

      fireEvent.click(screen.getByRole("checkbox", { name: /Include b anyway/ }));
      await waitFor(() => expect(callsFor("X")).toHaveLength(2));
      await waitFor(() => expect(saveButton().disabled).toBe(false));
      await save();

      fireEvent.click(screen.getByRole("tab", { name: "Axis Y" }));
      await screen.findByRole("tab", { name: "Axis Y", selected: true });
      expect(saveButton().disabled).toBe(true);
    });

    it("does not disable Save after a failed save", async () => {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serveSave([500]);
      renderRoute("/sessions/s1");
      await openSaveDialog();
      fireEvent.click(await screen.findByRole("button", { name: "Save" }));
      expect(await screen.findByText("disk is full")).toBeTruthy();
      fireEvent.click(saveButton());
      expect(await screen.findByText("Saved as r-1")).toBeTruthy();
    });
  });

  describe("analysis progress", () => {
    it("shows the queue, the download and the analysis in turn", async () => {
      let onProgress: ((p: import("@/analysis/client").AnalysisProgress) => void) | undefined;
      fake.analyze.mockImplementation((job, _signal, progress) => {
        if (job.axis === "X") onProgress = progress;
        return new Promise(() => {});
      });
      serve();
      renderRoute("/sessions/s1");
      expect(await screen.findByText("Waiting for the previous analysis…")).toBeTruthy();
      expect(screen.queryByRole("progressbar")).toBeNull();

      await act(async () => {
        onProgress?.({ phase: "downloading", loaded: 1048576, total: 4194304 });
      });
      expect(await screen.findByText("Downloading samples for axis X…")).toBeTruthy();
      const progress = screen.getByRole("progressbar", { name: "Download progress" });
      expect(progress.getAttribute("aria-valuenow")).toBe("25");
      expect(screen.getByText("1 MiB of 4 MiB")).toBeTruthy();

      await act(async () => {
        onProgress?.({ phase: "analysing" });
      });
      expect(await screen.findByText("Analysing axis X…")).toBeTruthy();
      expect(screen.queryByRole("progressbar")).toBeNull();
    });

    it("an unknown total shows an indeterminate bar", async () => {
      let onProgress: ((p: import("@/analysis/client").AnalysisProgress) => void) | undefined;
      fake.analyze.mockImplementation((job, _signal, progress) => {
        if (job.axis === "X") onProgress = progress;
        return new Promise(() => {});
      });
      serve();
      renderRoute("/sessions/s1");
      expect(await screen.findByText("Waiting for the previous analysis…")).toBeTruthy();
      await act(async () => {
        onProgress?.({ phase: "downloading", loaded: 1048576, total: null });
      });
      expect(await screen.findByText("Downloading samples for axis X…")).toBeTruthy();
      expect(screen.getByText("1 MiB")).toBeTruthy();
      const progress = screen.getByRole("progressbar", { name: "Download progress" });
      expect(progress.hasAttribute("aria-valuenow")).toBe(false);
    });
  });

  it("shows both axes in one panel in the tabs layout", async () => {
    fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
    serve();
    renderRoute("/sessions/s1");
    const panel = await screen.findByRole("region", { name: "Recommended input shaper" });
    await waitFor(() => expect(within(panel).getAllByText("mzv at 48.2 Hz")).toHaveLength(2));
    expect(screen.getAllByRole("region", { name: "Recommended input shaper" })).toHaveLength(1);
    const tab = screen.getByRole("tab", { name: "Axis X" });
    expect(panel.compareDocumentPosition(tab) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Axis Y" }));
    fireEvent.click(screen.getByRole("tab", { name: "Axis Y" }));
    await screen.findByRole("tab", { name: "Axis Y", selected: true });
    expect(within(panel).getAllByText("mzv at 48.2 Hz")).toHaveLength(2);
  });

  describe("the chip tabs that supply the recommendation", () => {
    const supplies = (label: string) =>
      screen.queryByRole("tab", { name: new RegExp(`^Supplies the recommendation\\s*${label}$`) });

    it("marks every contributor of Combined", async () => {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
      serve();
      renderRoute("/sessions/s1");
      await waitFor(() => expect(supplies("A")).toBeTruthy());
      expect(supplies("B")).toBeTruthy();
    });

    it("marks the chip Best Y chose", async () => {
      act(() => setDefaultProfile("rethonance"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
      serve();
      renderRoute("/sessions/s1");
      await waitFor(() => expect(supplies("A")).toBeTruthy());
      expect(supplies("B")).toBeNull();
    });

    it("marks a chosen chip", async () => {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
      serve();
      renderRoute("/sessions/s1");
      await chooseChip("a");
      await waitFor(() => expect(supplies("B")).toBeNull());
      expect(supplies("A")).toBeTruthy();
    });

    it("the chip tabs still do not change the recommendation", async () => {
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, SNIPPET]));
      serve();
      renderRoute("/sessions/s1");
      await chooseChip("a");
      await waitFor(() => expect(supplies("B")).toBeNull());
      const before = screen.getByRole("region", { name: "Recommended input shaper" }).textContent;
      fireEvent.click(screen.getByRole("tab", { name: /^B$/ }));
      await screen.findByRole("region", { name: "Chip b" });
      expect(screen.getByRole("region", { name: "Recommended input shaper" }).textContent).toBe(before);
      expect(supplies("A")).toBeTruthy();
    });
  });

  describe("side by side", () => {
    afterEach(() => act(() => setResultsLayout("tabs")));

    it("shows both axes in one panel side by side", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serve();
      renderRoute("/sessions/s1");
      const panel = await screen.findByRole("region", { name: "Recommended input shaper" });
      expect(screen.getAllByRole("region", { name: "Recommended input shaper" })).toHaveLength(1);
      await waitFor(() => expect(within(panel).getAllByText("mzv at 48.2 Hz")).toHaveLength(2));
      expect(screen.queryByRole("tab", { name: "Axis X" })).toBeNull();
      expect(screen.getAllByText("Axis X").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Axis Y").length).toBeGreaterThan(0);
      const config = within(panel).getByText(/shaper_type_x: mzv/, { selector: "pre" });
      expect(config.textContent).toContain("shaper_type_y: mzv");
      expect(config.textContent?.match(/\[input_shaper\]/g)).toHaveLength(1);
      expect(screen.getAllByLabelText(/Square corner velocity/)).toHaveLength(1);
    });

    it("opens side by side when no layout was chosen", async () => {
      act(() => setResultsLayout("side-by-side"));
      window.localStorage.clear();
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serve();
      renderRoute("/sessions/s1");
      await screen.findByRole("region", { name: "Recommended input shaper" });
      expect(screen.queryByRole("tab", { name: "Axis X" })).toBeNull();
    });

    it("keeps tabs for someone who chose them", async () => {
      act(() => setResultsLayout("tabs"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serve();
      renderRoute("/sessions/s1");
      await screen.findByRole("region", { name: "Recommended input shaper" });
      expect(screen.getByRole("tab", { name: "Axis X" })).toBeTruthy();
    });

    it("puts X first whatever order the axes were recorded in", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      const meta = twoAxisMeta();
      meta.segments = [...meta.segments].reverse();
      serve(meta);
      renderRoute("/sessions/s1");
      await screen.findAllByRole("region", { name: "Recommended input shaper" });
      const x = screen.getAllByText("Axis X")[0];
      const y = screen.getAllByText("Axis Y")[0];
      expect(x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it("keeps a chip tab selected that only one axis has, and shows nothing for it on the other", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockImplementation(async (job: { axis: string }) => {
        const a = analysis();
        if (job.axis === "Y") a.per_chip = a.per_chip.filter((c) => c.chip === "a");
        return result(a, [SNIPPET, SNIPPET]);
      });
      serve();
      renderRoute("/sessions/s1");
      const tab = await screen.findByRole("tab", { name: chipTabName(chipLabel("b")) });
      fireEvent.mouseDown(tab);
      fireEvent.click(tab);
      expect(await screen.findByRole("tab", { name: chipTabName(chipLabel("b")), selected: true })).toBeTruthy();
      expect(screen.getAllByRole("region", { name: "Chip b" })).toHaveLength(1);
    });

    it("keeps the tabs for a session with one recorded axis", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      const meta = twoAxisMeta();
      meta.segments = meta.segments.filter((s) => s.axis === "X");
      serve(meta);
      renderRoute("/sessions/s1");
      expect(await screen.findByRole("tab", { name: "Axis X" })).toBeTruthy();
      expect(screen.queryByRole("group", { name: "Axis Y" })).toBeNull();
    });

    it("applies the fit settings to both axes", async () => {
      act(() => setResultsLayout("side-by-side"));
      fake.analyze.mockResolvedValue(result(analysis(), [SNIPPET, null]));
      serve();
      renderRoute("/sessions/s1");
      await screen.findAllByRole("region", { name: "Recommended input shaper" });
      fireEvent.change(screen.getByLabelText(/Maximum corner rounding/), { target: { value: "0.1" } });
      fireEvent.click(screen.getByRole("button", { name: "Apply" }));
      await waitFor(() => expect(callsFor("X")).toHaveLength(2));
      await waitFor(() => expect(callsFor("Y")).toHaveLength(2));
      expect(callsFor("Y")[1][0].params.max_smoothing).toBe(0.1);
    });
  });
});
