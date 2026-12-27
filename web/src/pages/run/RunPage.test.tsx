import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { FinishedTest } from "@/lib/generated/FinishedTest";
import type { TestKind } from "@/lib/generated/TestKind";
import type { TestState } from "@/lib/generated/TestState";
import type { ChipsSnapshot } from "@/lib/generated/ChipsSnapshot";
import type { PrinterSettings } from "@/lib/generated/PrinterSettings";
import { queryKeys } from "@/lib/api/queries";
import { chip, chipsSnapshot, printerSettings } from "@/test/capture";
import type { ApiCall, Reply } from "@/test/http";
import { renderRoute } from "@/test/render";
import { apiPath, healthyStatus, stubApiWithStatus } from "@/test/status";
import { FakeSocket, stubWebSocket } from "@/test/websocket";

vi.mock("@/components/charts/EChart", () => ({
  EChart: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

interface Options {
  settings?: PrinterSettings;
  chips?: ChipsSnapshot;
  checked?: ChipsSnapshot;
  homed?: string | null;
  busy?: string | null;
  levelKind?: "z_tilt" | "quad_gantry_level" | null;
  start?: Reply | ((call: ApiCall) => Reply);
}

function api({
  settings = printerSettings(),
  chips = chipsSnapshot(),
  checked,
  start,
  homed = "xyz",
  busy = null,
  levelKind = null,
}: Options = {}) {
  return stubApiWithStatus((call) => {
    const path = apiPath(call);
    if (path === "settings") return { body: settings };
    if (path === "chips") return { body: chips };
    if (path === "chips/check") return { body: checked ?? chips };
    if (path === "printer")
      return {
        body: {
          homed_axes: homed,
          busy,
          level_kind: levelKind,
          level_command: levelKind ? "Z_TILT_ADJUST" : null,
        },
      };
    if (path === "printer/home") return { body: { homed: true } };
    if (path === "printer/prepare") return { body: { homed: true, levelled: true } };
    if (path === "tests" && call.method === "POST") {
      const reply = typeof start === "function" ? start(call) : start;
      return reply ?? { status: 202, body: { id: "test-1" } };
    }
    return { status: 404, body: { error: "not_found", message: "no" } };
  });
}

const startButton = () => screen.getByRole("button", { name: /Run test|Checking printer/ }) as HTMLButtonElement;
const thumb = (index: number) => document.querySelectorAll<HTMLInputElement>('input[type="range"]')[index];
const mode = () => screen.getByRole("combobox", { name: "Mode" }).textContent;
async function chooseMode(name: "Pulse" | "Sweep") {
  fireEvent.click(screen.getByRole("combobox", { name: "Mode" }));
  const option = await screen.findByRole("option", { name });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
}
const isOn = (name: string) => screen.getByRole("switch", { name }).getAttribute("aria-checked") === "true";
const field = (label: RegExp | string) => screen.getByLabelText(label) as HTMLInputElement;
const posted = (calls: ApiCall[]) => calls.filter((c) => c.method === "POST" && apiPath(c) === "tests");

async function open(options?: Options) {
  const calls = api(options);
  renderRoute("/run/shaper");
  await screen.findByRole("button", { name: "Run test" });
  await waitFor(() => expect(screen.queryByText(/Checking whether the printer is homed/)).toBeNull());
  return calls;
}

describe("the run screen", () => {
  beforeEach(() => stubWebSocket({ idle: true }));

  it("disables Start and says why while the printer is not fully homed", async () => {
    api({ homed: "xy" });
    renderRoute("/run/shaper");
    expect(await screen.findByText("Home the printer first. Not homed: Z.")).toBeTruthy();
    expect(startButton().disabled).toBe(true);
  });

  it("disables Start and says why while the printer is busy", async () => {
    api({ busy: "The printer is homing." });
    renderRoute("/run/shaper");
    expect((await screen.findAllByText("The printer is homing.")).length).toBeGreaterThan(0);
    expect(startButton().disabled).toBe(true);
  });

  it("enables Start when the printer is not busy", async () => {
    api({ busy: null });
    renderRoute("/run/shaper");
    await waitFor(() => expect(startButton().disabled).toBe(false));
  });

  it("names every axis when none is homed", async () => {
    api({ homed: null });
    renderRoute("/run/shaper");
    expect(await screen.findByText("Home the printer first. Not homed: X, Y, Z.")).toBeTruthy();
  });

  it("offers Home all before Run test while the printer is not fully homed, and homes all axes", async () => {
    const calls = api({ homed: "xy" });
    renderRoute("/run/shaper");
    const home = await screen.findByRole("button", { name: "Home all" });
    expect(home.textContent).toBe("HOME ALL");
    expect(home.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(home);
    await waitFor(() =>
      expect(
        calls.some(
          (c) => c.method === "POST" && apiPath(c) === "printer/home" && c.body === JSON.stringify({ axes: "all" }),
        ),
      ).toBe(true),
    );
  });

  it("offers PREP instead of Home all on a printer that can level, in the same outline style", async () => {
    const calls = api({ homed: "xy", levelKind: "z_tilt" });
    renderRoute("/run/shaper");
    const prep = await screen.findByRole("button", { name: "Prepare the printer" });
    expect(prep.textContent).toBe("PREP");
    expect(prep.title).toBe("Runs G28, Z_TILT_ADJUST, then G28 Z");
    expect(prep.className).not.toContain("bg-primary");
    expect(screen.queryByRole("button", { name: "Home all" })).toBeNull();
    expect(prep.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(prep);
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && apiPath(c) === "printer/prepare")).toBe(true));
  });

  it("shows no PREP button once the printer is homed", async () => {
    await open({ homed: "xyz", levelKind: "z_tilt" });
    expect(screen.queryByRole("button", { name: "Prepare the printer" })).toBeNull();
  });

  it("shows no Home all button once the printer is homed", async () => {
    await open({ homed: "xyz" });
    expect(screen.queryByRole("button", { name: "Home all" })).toBeNull();
  });

  it("disables Home all while the printer is busy", async () => {
    api({ homed: "xy", busy: "The printer is homing." });
    renderRoute("/run/shaper");
    expect(((await screen.findByRole("button", { name: "Home all" })) as HTMLButtonElement).disabled).toBe(true);
  });

  it("fills the fields with the printer values, preselects the mode and enables Start", async () => {
    await open();
    expect(field(/End frequency/).value).toBe("135");
    expect(field(/Acceleration per Hz/).value).toBe("60");
    expect(mode()).toContain("Sweep");
    expect(isOn("lis2dw ebb36")).toBe(true);
    expect(isOn("adxl345")).toBe(false);
    expect((startButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("preselects pulse when the printer sweeps with a period of 0", async () => {
    await open({ settings: { ...printerSettings(), default_mode: "Pulse" } });
    expect(mode()).toContain("Pulse");
  });

  it("marks an unreadable freq_end as required and keeps Start disabled until it has a value", async () => {
    await open({
      settings: printerSettings({ freq_end: { value: null, overridable: true, needed: true } }),
    });
    const input = field(/End frequency/);
    expect(input.placeholder).toBe("required");
    expect(input.getAttribute("aria-required")).toBe("true");
    expect((startButton() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "100" } });
    expect((startButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps Start disabled and says why without a [resonance_tester] section", async () => {
    await open({ settings: { ...printerSettings(), resonance_tester_configured: false } });
    // The visible warning and the screen reader's copy of why Start is disabled.
    expect(screen.getAllByText(/no \[resonance_tester\] section/).length).toBeGreaterThan(1);
    expect((startButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("posts only the overridden fields with the chosen chips and points", async () => {
    const calls = await open();
    fireEvent.change(field(/End frequency/), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("switch", { name: "Y" }));
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(JSON.parse(String(posted(calls)[0].body))).toEqual({
      chips: ["lis2dw ebb36"],
      kind: "axes",
      axes: ["X"],
      mode: "Sweep",
      overrides: { freq_end: 100 },
      points: [[150.5, 154, 20]],
    });
  });

  it("sends no override for a value equal to the printer's or for a cleared field", async () => {
    const calls = await open();
    fireEvent.change(field(/End frequency/), { target: { value: "135" } });
    fireEvent.change(field(/Hz per second/), { target: { value: "" } });
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(JSON.parse(String(posted(calls)[0].body)).overrides).toEqual({});
  });

  describe("the sweeping period", () => {
    const withPeriod = (value: number | null) => ({
      settings: {
        ...printerSettings({ sweeping_period: { value, overridable: true, needed: false } }),
        default_mode: "Pulse" as const,
      },
    });
    const sentBody = async (calls: ApiCall[]) => {
      fireEvent.click(startButton());
      await waitFor(() => expect(posted(calls)).toHaveLength(1));
      return JSON.parse(String(posted(calls)[0].body));
    };

    it("falls back to 1.2 and sends it when the printer reports 0", async () => {
      const calls = await open(withPeriod(0));
      await chooseMode("Sweep");
      await waitFor(() => expect(field(/Sweeping period/).value).toBe("1.2"));
      expect(field(/Sweeping period/).placeholder).toBe("1.2");
      const body = await sentBody(calls);
      expect(body.mode).toBe("Sweep");
      expect(body.overrides.sweeping_period).toBe(1.2);
    });

    it("falls back to 1.2 when the printer reports nothing", async () => {
      const calls = await open(withPeriod(null));
      await chooseMode("Sweep");
      await waitFor(() => expect(field(/Sweeping period/).value).toBe("1.2"));
      expect((await sentBody(calls)).overrides.sweeping_period).toBe(1.2);
    });

    it("keeps the printer's value above 0 and sends no override", async () => {
      const calls = await open(withPeriod(0.8));
      await chooseMode("Sweep");
      await waitFor(() => expect(field(/Sweeping period/).value).toBe("0.8"));
      expect((await sentBody(calls)).overrides).toEqual({});
    });

    it("lets a typed value win and returns to the default when cleared", async () => {
      const calls = await open(withPeriod(0));
      await chooseMode("Sweep");
      await waitFor(() => expect(field(/Sweeping period/).value).toBe("1.2"));
      fireEvent.change(field(/Sweeping period/), { target: { value: "2" } });
      fireEvent.change(field(/Sweeping period/), { target: { value: "" } });
      expect(field(/Sweeping period/).placeholder).toBe("1.2");
      fireEvent.change(field(/Sweeping period/), { target: { value: "2" } });
      expect((await sentBody(calls)).overrides.sweeping_period).toBe(2);
    });

    it("sends the default when the typed value was cleared", async () => {
      const calls = await open(withPeriod(0));
      await chooseMode("Sweep");
      fireEvent.change(await waitFor(() => field(/Sweeping period/)), { target: { value: "" } });
      expect((await sentBody(calls)).overrides.sweeping_period).toBe(1.2);
    });

    it("leaves pulse mode alone", async () => {
      const calls = await open(withPeriod(0));
      expect(screen.queryByLabelText(/Sweeping period/)).toBeNull();
      expect((await sentBody(calls)).overrides).toEqual({});
    });
  });

  it("shows a daemon message beside the field it names", async () => {
    await open({
      start: {
        status: 400,
        body: { error: "invalid_request", message: "hz_per_sec: must be above 0 and at most 2" },
      },
    });
    fireEvent.click(startButton());
    const alert = await screen.findByText("must be above 0 and at most 2");
    expect(alert.id).toBe("error-hz_per_sec");
    expect(field(/Hz per second/).getAttribute("aria-invalid")).toBe("true");
  });

  it("lists every failed pre-flight check", async () => {
    await open({
      start: {
        status: 409,
        body: {
          error: "preflight_failed",
          message: "2 checks failed",
          failures: [
            { check: "homed", message: "home X, Y and Z first; not homed: Z" },
            { check: "toolhead_idle", message: "the toolhead is Printing; wait until it is idle" },
          ],
        },
      },
    });
    fireEvent.click(startButton());
    expect(await screen.findByText("home X, Y and Z first; not homed: Z")).toBeTruthy();
    expect(screen.getByText("the toolhead is Printing; wait until it is idle")).toBeTruthy();
  });

  it("disables Start while the request is pending and sends nothing on a second click", async () => {
    let release: (response: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    let posts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const path = new URL(String(input)).pathname.replace(/^.*\/api\//, "");
        if (path === "tests") {
          posts += 1;
          return pending;
        }
        const body =
          path === "status"
            ? healthyStatus
            : path === "settings"
              ? printerSettings()
              : path === "printer"
                ? { homed_axes: "xyz", busy: null }
                : chipsSnapshot();
        return new Response(JSON.stringify(body), { status: 200 });
      }),
    );
    renderRoute("/run/shaper");
    const run = (await screen.findByRole("button", { name: "Run test" })) as HTMLButtonElement;
    await waitFor(() => expect(run.disabled).toBe(false));
    fireEvent.click(run);
    const busy = await screen.findByRole("button", { name: "Checking printer…" });
    expect((busy as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(busy);
    fireEvent.submit(busy.closest("form")!);
    expect(posts).toBe(1);
    release(new Response(JSON.stringify({ id: "test-1" }), { status: 202 }));
    // The 202 hands over to the starting view.
    expect(await screen.findByText("Starting…")).toBeTruthy();
    expect(posts).toBe(1);
  });

  it("turns an axis on and off with a switch and refuses to start with none", async () => {
    await open();
    const x = screen.getByRole("switch", { name: "X" });
    const y = screen.getByRole("switch", { name: "Y" });
    expect(x.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(x);
    expect(x.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(y);
    expect(screen.getByText("Choose at least one axis.")).toBeTruthy();
    expect((startButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("starts the range slider at the printer's range and follows the typed values", async () => {
    await open();
    const start = () => thumb(0);
    const end = () => thumb(1);
    expect([start().value, end().value]).toEqual(["5", "135"]);
    fireEvent.change(field(/End frequency/), { target: { value: "100" } });
    expect(end().value).toBe("100");
    expect(start().value).toBe("5");
  });

  it("moving a thumb overrides only that end of the range", async () => {
    const calls = await open();
    fireEvent.change(thumb(1), { target: { value: "90" } });
    expect(field(/End frequency/).value).toBe("90");
    expect(field(/Start frequency/).value).toBe("5");
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    expect(JSON.parse(String(posted(calls)[0].body)).overrides).toEqual({ freq_end: 90 });
  });

  it("adds a point after any row with its plus and removes one with the minus", async () => {
    await open();
    const xs = () =>
      [...document.querySelectorAll<HTMLInputElement>('input[id^="point-"][id$="-x"]')].map((i) => i.value);
    const hidden = (el: Element) => el.className.includes("invisible");
    expect(hidden(screen.getByRole("button", { name: "Remove point 1" }))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add a point after point 1" }));
    fireEvent.change(document.getElementById("point-1-x") as HTMLInputElement, { target: { value: "200" } });
    expect(xs()).toEqual(["150.5", "200"]);
    expect(hidden(screen.getByRole("button", { name: "Remove point 1" }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Add a point after point 1" }));
    expect(xs()).toEqual(["150.5", "150.5", "200"]);
    fireEvent.click(screen.getByRole("button", { name: "Remove point 2" }));
    expect(xs()).toEqual(["150.5", "200"]);
  });

  it("fills the points from the pattern menu on the first row", async () => {
    await open();
    const xs = () =>
      [...document.querySelectorAll<HTMLInputElement>('input[id^="point-"][id$="-x"]')].map((i) => i.value);
    expect(screen.getAllByRole("button", { name: /Pattern/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: /Pattern/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "3 x 3 Grid" }));
    await waitFor(() => expect(xs()).toHaveLength(9));
    expect(xs().slice(0, 3)).toEqual(["20", "150.5", "281"]);
    fireEvent.click(screen.getByRole("button", { name: /Pattern/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Center + Corners" }));
    await waitFor(() => expect(xs()).toHaveLength(5));
  });

  it("hides the sweeping fields in pulse mode", async () => {
    await open();
    expect(screen.queryByLabelText(/Sweeping period/)).toBeTruthy();
    await chooseMode("Pulse");
    await waitFor(() => expect(screen.queryByLabelText(/Sweeping period/)).toBeNull());
    expect(screen.queryByLabelText(/Sweeping acceleration/)).toBeNull();
    expect(screen.getByLabelText(/End frequency/)).toBeTruthy();
  });

  it("lets chips be toggled and refuses to start with none", async () => {
    const calls = await open();
    fireEvent.click(screen.getByRole("switch", { name: "adxl345" }));
    expect(isOn("adxl345")).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "lis2dw ebb36" }));
    fireEvent.click(screen.getByRole("switch", { name: "adxl345" }));
    expect(screen.getByText("Choose at least one chip.")).toBeTruthy();
    expect((startButton() as HTMLButtonElement).disabled).toBe(true);
    expect(posted(calls)).toHaveLength(0);
  });

  it("disables the switch of an unavailable chip", async () => {
    await open({
      chips: chipsSnapshot({
        chips: [chip("adxl345"), chip("lis2dw ebb36", { availability: { state: "unavailable", reason: "gone" } })],
      }),
    });
    expect(screen.getByRole("switch", { name: "lis2dw ebb36" }).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("switch", { name: "adxl345" }).getAttribute("aria-disabled")).not.toBe("true");
  });

  it("shows the form once the printer becomes ready after the page opened during startup", async () => {
    let ready = false;
    const starting = {
      moonraker: { state: "connecting" as const, message: null, version: null },
      klippy: { state: "unknown" as const, message: null },
      storage: { state: "waiting" as const },
    };
    stubApiWithStatus(
      (call) => {
        const path = apiPath(call);
        if (path === "settings") {
          return ready
            ? { body: printerSettings() }
            : {
                status: 503,
                body: { error: "moonraker_unavailable", message: "the daemon is not connected to Moonraker" },
              };
        }
        if (path === "chips") {
          return { body: ready ? chipsSnapshot() : chipsSnapshot({ known: false, current: false, chips: [] }) };
        }
        return { status: 404, body: { error: "not_found", message: "no" } };
      },
      () => ({ body: ready ? healthyStatus : starting }),
    );
    const { client } = renderRoute("/run/shaper");
    expect(await screen.findByText("the daemon is not connected to Moonraker")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();

    ready = true;
    await client.invalidateQueries({ queryKey: queryKeys.status });
    expect(await screen.findByRole("button", { name: "Run test" })).toBeTruthy();
    expect(isOn("lis2dw ebb36")).toBe(true);
  });
});

describe("the run test routes", () => {
  it("sends /run to the input shaper page", async () => {
    api();
    const { router } = renderRoute("/run");
    await screen.findByRole("heading", { name: "Input shaper" });
    expect(router.state.location.pathname).toBe("/run/shaper");
  });
});

describe("the belts form", () => {
  beforeEach(() => stubWebSocket({ idle: true }));

  const MINIMUMS = "Belt tests need Klipper v0.12.0 or newer, or Kalico v2026.01.00 or newer.";
  const OLD_WARNING =
    "This printer runs software older than Klipper v0.12.0 or Kalico v2026.01.00. A belt test may be refused after the toolhead moves to the test point.";

  const withMachine = (
    kinematics: string | null,
    version_support: PrinterSettings["version_support"] = "supported",
  ): PrinterSettings => {
    const base = printerSettings();
    return { ...base, version_support, machine: { ...base.machine, kinematics } };
  };
  async function openBelts(settings: PrinterSettings = withMachine("corexy")) {
    const calls = api({ settings });
    renderRoute("/run/belts");
    await screen.findByRole("button", { name: "Run test" });
    await waitFor(() => expect(screen.queryByText(/Checking whether the printer is homed/)).toBeNull());
    return calls;
  }

  it("the_belts_page_is_unavailable_on_cartesian_or_unknown_kinematics", async () => {
    for (const kinematics of ["cartesian", "delta", null]) {
      api({ settings: withMachine(kinematics) });
      renderRoute("/run/belts");
      expect(await screen.findByText("Belt tests need a CoreXY or CoreXZ printer.")).toBeTruthy();
      expect(screen.queryByRole("button", { name: /Run test/ })).toBeNull();
      cleanup();
    }
  });

  it("the_belts_page_is_titled_belts_and_offered_on_limited_corexy", async () => {
    await openBelts(withMachine("limited_corexy"));
    expect(screen.getByRole("heading", { name: "Belts" })).toBeTruthy();
  });

  it("the_input_shaper_page_has_no_belts_tab_and_posts_kind_axes_with_axes", async () => {
    const calls = await open({ settings: withMachine("corexy") });
    expect(screen.queryByRole("tab", { name: "Belts" })).toBeNull();
    expect(screen.queryByText(MINIMUMS)).toBeNull();
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const body = JSON.parse(String(posted(calls)[0].body));
    expect(body.kind).toBe("axes");
    expect(body.axes).toEqual(["X", "Y"]);
  });

  it("the_belts_form_has_no_axis_choice_and_one_point", async () => {
    await openBelts();
    expect(screen.queryByRole("switch", { name: "X" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Y" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Add a point after/ })).toBeNull();
    expect(document.querySelectorAll('input[id^="point-"][id$="-x"]')).toHaveLength(1);
    expect(screen.queryByText("Points")).toBeNull();
    expect(screen.queryByRole("button", { name: "Pattern" })).toBeNull();
    expect(screen.getByText("Test point")).toBeTruthy();
    expect(field("Point 1 X").value).toBe("150.5");
    expect(screen.getByRole("combobox", { name: "Mode" })).toBeTruthy();
    expect(field(/End frequency/).value).toBe("135");
  });

  it("the_belts_form_does_not_state_the_supported_minimums", async () => {
    for (const support of ["supported", "unknown", "too_old"] as const) {
      await openBelts(withMachine("corexy", support));
      expect(screen.queryByText(MINIMUMS)).toBeNull();
      cleanup();
    }
  });

  it("the_belts_form_warns_when_version_support_is_too_old_and_still_allows_starting", async () => {
    await openBelts(withMachine("corexy", "too_old"));
    expect(screen.getByText(OLD_WARNING)).toBeTruthy();
    expect(startButton().disabled).toBe(false);
  });

  it("the_belts_form_shows_no_warning_when_version_support_is_supported_or_unknown", async () => {
    for (const support of ["supported", "unknown"] as const) {
      await openBelts(withMachine("corexy", support));
      expect(screen.queryByText(OLD_WARNING)).toBeNull();
      cleanup();
    }
  });

  it("starting_a_belt_test_posts_kind_belts_without_axes", async () => {
    const calls = await openBelts();
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    const body = JSON.parse(String(posted(calls)[0].body));
    expect(body).toEqual({
      chips: ["lis2dw ebb36"],
      kind: "belts",
      mode: "Sweep",
      overrides: {},
      points: [[150.5, 154, 20]],
    });
    expect("axes" in body).toBe(false);
  });
});

describe("the belts form on CoreXZ", () => {
  beforeEach(() => stubWebSocket({ idle: true }));

  const corexz = (limit: number | null = 1000): PrinterSettings => {
    const base = printerSettings();
    const z = printerSettings({
      freq_end: { value: 100, overridable: true, needed: true },
      accel_per_hz: { value: 15, overridable: true, needed: true },
      sweeping_accel: { value: 50, overridable: true, needed: false },
    }).settings;
    return {
      ...base,
      machine: { ...base.machine, kinematics: "corexz" },
      z_sweep: { settings: z, max_accel: limit },
    };
  };
  const strength = () => field(/Acceleration per Hz/).value;
  const end = (value: string) => fireEvent.change(field(/End frequency/), { target: { value } });
  async function openXz(settings: PrinterSettings, chips?: ChipsSnapshot) {
    const calls = api({ settings, chips });
    renderRoute("/run/belts");
    await screen.findByRole("button", { name: "Run test" });
    await waitFor(() => expect(screen.queryByText(/Checking whether the printer is homed/)).toBeNull());
    return calls;
  }
  async function start(calls: ApiCall[]) {
    fireEvent.click(startButton());
    await waitFor(() => expect(posted(calls)).toHaveLength(1));
    return JSON.parse(String(posted(calls)[0].body));
  }

  it("shows_the_z_settings_and_the_fitted_strength_and_leaves_the_fit_to_the_daemon", async () => {
    const calls = await openXz(corexz());
    expect(field(/End frequency/).value).toBe("100");
    expect(strength()).toBe("9.5");
    expect(screen.getByText(/Full strength needs max_accel and max_z_accel of 1550/)).toBeTruthy();
    expect((await start(calls)).overrides).toEqual({});
  });

  it("typing_the_printers_own_strength_sends_it", async () => {
    const calls = await openXz(corexz());
    fireEvent.change(field(/Acceleration per Hz/), { target: { value: "15" } });
    expect((await start(calls)).overrides).toEqual({ accel_per_hz: 15 });
  });

  it("disables_start_below_half_strength_unless_a_strength_is_typed", async () => {
    const calls = await openXz(corexz(799));
    expect(screen.getByText("This test needs max_accel and max_z_accel of at least 800 mm/s².")).toBeTruthy();
    expect(startButton().disabled).toBe(true);
    fireEvent.change(field(/Acceleration per Hz/), { target: { value: "3" } });
    expect(startButton().disabled).toBe(false);
    expect((await start(calls)).overrides).toEqual({ accel_per_hz: 3 });
  });

  it("the_fit_follows_the_end_frequency_and_the_mode", async () => {
    await openXz(corexz(799));
    expect(startButton().disabled).toBe(true);
    end("60");
    expect(strength()).toBe("12.4");
    expect(startButton().disabled).toBe(false);
    end("100");
    await chooseMode("Pulse");
    expect(strength()).toBe("7.9");
    expect(startButton().disabled).toBe(false);
    await chooseMode("Sweep");
    expect(startButton().disabled).toBe(true);
  });

  it("says_when_the_firmware_cannot_shake_along_z", async () => {
    api({ settings: { ...corexz(), z_sweep: null } });
    renderRoute("/run/belts");
    expect(await screen.findByText(/This printer's firmware cannot shake along Z/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Run test/ })).toBeNull();
  });

  it("names_the_missing_resonance_tester_section_before_the_firmware", async () => {
    api({ settings: { ...corexz(), z_sweep: null, resonance_tester_configured: false } });
    renderRoute("/run/belts");
    expect((await screen.findAllByText(/no \[resonance_tester\] section/)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/cannot shake along Z/)).toBeNull();
  });

  it("selects_the_x_chips_only", async () => {
    const chips = chipsSnapshot({ defaults: { x: ["adxl345"], y: ["lis2dw ebb36"] } });
    const calls = await openXz(corexz(), chips);
    expect((await start(calls)).chips).toEqual(["adxl345"]);
  });
});

describe("the run parameters card", () => {
  beforeEach(() => stubWebSocket({ idle: true }));

  const EXPLANATION = /The fields start with the printer's values/;
  const reset = () => screen.getByRole("button", { name: "Reset" }) as HTMLButtonElement;

  it("has_no_explanatory_paragraph_on_either_page", async () => {
    await open();
    expect(screen.queryByText(EXPLANATION)).toBeNull();
    cleanup();
    api({ settings: { ...printerSettings(), machine: { ...printerSettings().machine, kinematics: "corexy" } } });
    renderRoute("/run/belts");
    await screen.findByRole("button", { name: "Run test" });
    expect(screen.queryByText(EXPLANATION)).toBeNull();
  });

  it("reset_is_disabled_until_a_parameter_is_overridden", async () => {
    await open();
    expect(reset().disabled).toBe(true);
    fireEvent.change(field(/Hz per second/), { target: { value: "5" } });
    expect(reset().disabled).toBe(false);
  });

  it("reset_restores_the_printers_values_and_leaves_chips_mode_and_points_alone", async () => {
    await open();
    const printerHzPerSec = field(/Hz per second/).value;
    const printerEnd = field(/End frequency/).value;
    await chooseMode("Pulse");
    fireEvent.change(document.getElementById("point-0-x") as HTMLInputElement, { target: { value: "99" } });
    fireEvent.change(field(/Hz per second/), { target: { value: "abc" } });
    fireEvent.change(field(/End frequency/), { target: { value: "100" } });
    const chipsBefore = screen.getAllByRole("switch").map((s) => s.getAttribute("aria-checked"));
    fireEvent.click(reset());
    expect(field(/Hz per second/).value).toBe(printerHzPerSec);
    expect(field(/End frequency/).value).toBe(printerEnd);
    expect(screen.queryByText("Enter a number.")).toBeNull();
    expect(mode()).toContain("Pulse");
    expect((document.getElementById("point-0-x") as HTMLInputElement).value).toBe("99");
    expect(screen.getAllByRole("switch").map((s) => s.getAttribute("aria-checked"))).toEqual(chipsBefore);
    expect(reset().disabled).toBe(true);
  });
});

describe("a test of the other kind", () => {
  beforeEach(() => stubWebSocket());

  const running = (kind: TestKind): TestState => ({
    id: "test-9",
    kind,
    phase: "measuring",
    segment: 1,
    segments: 2,
    axis: null,
    position: [150, 150, 20],
    planned_directions: null,
    direction_degrees: null,
    speed_mm_s: null,
    speed_step: null,
    speed_steps: null,
    expected_segment_seconds: 100,
    elapsed_seconds: 5,
    frequency_hz: 20,
    frequency_range: [10, 135],
    chips: [{ chip: "lis2dw ebb36", level: null, warnings: [] }],
  });
  const ended = (kind: TestKind): FinishedTest => ({
    id: "test-9",
    kind,
    outcome: "failed",
    reason: "boom",
    code: null,
    session_id: null,
    motion_uncertain: false,
    needs_restart: false,
  });
  async function openWith(path: string, snapshot: { test: TestState | null; last: FinishedTest | null }) {
    api({ settings: { ...printerSettings(), machine: { ...printerSettings().machine, kinematics: "corexy" } } });
    renderRoute(path);
    await waitFor(() => expect(FakeSocket.instances.length).toBeGreaterThan(0));
    FakeSocket.latest.open();
    FakeSocket.latest.send(snapshot);
  }

  it.each([
    ["/run/shaper", "belts"],
    ["/run/belts", "axes"],
    ["/run/shaper", "axes_map"],
    ["/run/belts", "axes_map"],
  ] as const)("on %s a running %s test shows the form, not its progress", async (path, other) => {
    await openWith(path, { test: running(other), last: null });
    expect(await screen.findByRole("button", { name: /Run test|Checking printer/ })).toBeTruthy();
    expect(screen.queryByLabelText("Segment progress")).toBeNull();
    expect(screen.queryByText(/test is running/)).toBeNull();
  });

  it.each([
    ["/run/shaper", "belts"],
    ["/run/belts", "axes"],
  ] as const)("on %s a finished %s test shows the form, not the result", async (path, other) => {
    await openWith(path, { test: null, last: ended(other) });
    expect(await screen.findByRole("button", { name: /Run test|Checking printer/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Test failed" })).toBeNull();
    expect(screen.queryByText("boom")).toBeNull();
  });

  it.each([
    ["/run/shaper", "axes"],
    ["/run/belts", "belts"],
  ] as const)("on %s a finished %s test shows its result", async (path, own) => {
    await openWith(path, { test: null, last: ended(own) });
    expect(await screen.findByRole("heading", { name: "Test failed" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Run test" })).toBeNull();
  });

  it.each([
    ["/run/shaper", "axes"],
    ["/run/belts", "belts"],
  ] as const)("on %s a running %s test shows progress, no notice", async (path, own) => {
    await openWith(path, { test: running(own), last: null });
    expect(await screen.findByLabelText("Segment progress")).toBeTruthy();
    expect(screen.queryByText(/test is running\./)).toBeNull();
  });
});
