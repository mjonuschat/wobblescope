import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { Reply } from "@/test/http";
import { stubApiWithStatus as stubApi } from "@/test/status";
import { queryKeys } from "@/lib/api/queries";
import type { StatusResponse } from "@/lib/generated/StatusResponse";
import { renderRoute } from "@/test/render";
import { healthyStatus } from "@/test/status";
import { summary, usage } from "@/test/summaries";

const waiting = { error: "storage_unavailable", message: "waiting for Moonraker" };

function api(
  sessions = [summary("s1"), summary("s2")],
  extra: (path: string, method: string) => Reply | null = () => null,
) {
  return stubApi(({ url, method }) => {
    const path = url.pathname.replace(/^.*\/api\//, "");
    const custom = extra(path, method);
    if (custom) return custom;
    if (path === "storage") return { body: usage };
    if (path === "sessions") return { body: { sessions } };
    return { status: 404, body: { error: "not_found", message: "no" } };
  });
}

describe("the sessions page", () => {
  it("shows a failed pin as a toast", async () => {
    api([summary("s1")], (path, method) =>
      method === "PATCH" && path === "sessions/s1"
        ? { status: 500, body: { error: "internal", message: "could not pin s1" } }
        : null,
    );
    renderRoute("/sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Pin" }));
    expect(await screen.findByText("could not pin s1")).toBeTruthy();
  });

  it("lists sessions in the order returned with chips and size, and outlines the unpin button of a pinned one", async () => {
    api([
      summary("newest", { chips: ["adxl345", "lis2dw ebb36"], size_bytes: 1536, pinned: true }),
      summary("older", { size_bytes: 3 * 1024 ** 2 }),
      summary("oldest", { source: "CsvImport", mode: null }),
    ]);
    renderRoute("/sessions");
    const rows = await screen.findAllByRole("row");
    const text = rows.slice(1).map((r) => r.textContent);
    expect(text[0]).toContain("newest");
    expect(text[0]).toContain("adxl345, lis2dw ebb36");
    expect(text[0]).toContain("1.5 KiB");
    expect(within(rows[1]).getByRole("button", { name: "Unpin" }).className).toContain("border-primary");
    expect(within(rows[1]).queryByText("Pinned")).toBeNull();
    expect(text[1]).toContain("older");
    expect(text[1]).toContain("3 MiB");
    expect(within(rows[2]).getByRole("button", { name: "Pin" }).className).not.toContain("border-primary");
  });

  it("shows each session's type and no mode column", async () => {
    api([
      summary("a", { kind: "axes" }),
      summary("b", { kind: "belts" }),
      summary("c", { kind: "vibrations" }),
      summary("d", { kind: "axesmap" }),
      summary("e", { kind: "other" }),
    ]);
    renderRoute("/sessions");
    const rows = (await screen.findAllByRole("row")).slice(1);
    const labels = ["Input shaper", "Belts", "Vibrations", "Axes map", "Other"];
    rows.forEach((row, i) => {
      expect(within(row).getByText(labels[i])).toBeTruthy();
    });
    expect(screen.queryByRole("columnheader", { name: "Mode" })).toBeNull();
  });

  it("offers the types present in the list, in a fixed order, and requests the chosen one", async () => {
    const calls = api([summary("a", { kind: "other" }), summary("b", { kind: "belts" }), summary("c")]);
    renderRoute("/sessions");
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: "Filter Type" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Type" }));
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["All types", "Input shaper", "Belts", "Other"]);
    const belts = options[2];
    fireEvent.pointerDown(belts);
    fireEvent.pointerUp(belts);
    fireEvent.click(belts);
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.pathname.endsWith("/sessions") && c.url.searchParams.get("kind") === "belts"),
      ).toBe(true),
    );
  });

  it("links each row to the session's zip download", async () => {
    api([summary("s1")]);
    renderRoute("/sessions");
    const link = (await screen.findByLabelText("Download")) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toMatch(/\/api\/sessions\/s1\/download$/);
    expect(link.hasAttribute("download")).toBe(true);
  });

  it('requests only pinned sessions when "pinned only" is chosen', async () => {
    const calls = api();
    renderRoute("/sessions");
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: "Filter Pinned" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Pinned" }));
    const option = await screen.findByRole("option", { name: "Pinned only" });
    fireEvent.pointerDown(option);
    fireEvent.pointerUp(option);
    fireEvent.click(option);
    await waitFor(() =>
      expect(
        calls.some((c) => c.url.pathname.endsWith("/sessions") && c.url.searchParams.get("pinned") === "true"),
      ).toBe(true),
    );
  });

  it("requests a date range picked on the calendar and clears it", async () => {
    const calls = api();
    renderRoute("/sessions");
    await screen.findAllByRole("row");
    fireEvent.click(screen.getByRole("button", { name: "Filter Created" }));
    const now = new Date();
    const day = (date: number) =>
      document.querySelector<HTMLElement>(
        `[data-day="${new Date(now.getFullYear(), now.getMonth(), date).toLocaleDateString()}"]`,
      );
    await waitFor(() => expect(day(3)).not.toBeNull());
    fireEvent.click(day(3) as HTMLElement);
    fireEvent.click(day(5) as HTMLElement);
    const ranged = () =>
      calls.some(
        (c) =>
          c.url.pathname.endsWith("/sessions") &&
          c.url.searchParams.get("created_from") === new Date(now.getFullYear(), now.getMonth(), 3).toISOString() &&
          c.url.searchParams.get("created_to") === new Date(now.getFullYear(), now.getMonth(), 6).toISOString(),
      );
    await waitFor(() => expect(ranged()).toBe(true));
    expect(screen.getByRole("button", { name: "Filter Created" }).className).toContain("text-primary");
    fireEvent.click(screen.getByRole("button", { name: "Clear dates" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Clear dates" })).toBeNull());
    expect(screen.getByRole("button", { name: "Filter Created" }).className).not.toContain("text-primary");
  });

  it("keeps the column filters when a filter matches nothing, and marks the active one", async () => {
    stubApi(({ url }) => {
      const path = url.pathname.replace(/^.*\/api\//, "");
      if (path === "storage") return { body: usage };
      if (path === "sessions") {
        return { body: { sessions: url.searchParams.get("pinned") === "true" ? [] : [summary("s1")] } };
      }
      return { status: 404, body: { error: "not_found", message: "no" } };
    });
    renderRoute("/sessions");
    await screen.findByText("s1");
    fireEvent.click(screen.getByRole("button", { name: "Filter Pinned" }));
    const option = await screen.findByRole("option", { name: "Pinned only" }, { timeout: 100 }).catch(async () => {
      fireEvent.click(await screen.findByRole("combobox", { name: "Pinned" }));
      return screen.findByRole("option", { name: "Pinned only" });
    });
    fireEvent.pointerDown(option);
    fireEvent.pointerUp(option);
    fireEvent.click(option);
    expect(await screen.findByText("No sessions match these filters.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Filter Pinned" }).className).toContain("text-primary");
  });

  it("pins an unpinned row with PATCH and shows it pinned afterwards", async () => {
    let pinned = false;
    const calls = api([], (path, method) => {
      if (path === "sessions" && method === "GET") return { body: { sessions: [summary("s1", { pinned })] } };
      if (path === "sessions/s1" && method === "PATCH") {
        pinned = true;
        return { body: summary("s1", { pinned: true }) };
      }
      return null;
    });
    renderRoute("/sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Pin" }));
    expect(await screen.findByRole("button", { name: "Unpin" })).toBeTruthy();
    const patch = calls.find((c) => c.method === "PATCH")!;
    expect(patch.body).toBe('{"pinned":true}');
  });

  it("shows a failed pin on its row", async () => {
    api([summary("s1")], (_path, method) =>
      method === "PATCH" ? { status: 500, body: { error: "internal", message: "disk exploded" } } : null,
    );
    renderRoute("/sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Pin" }));
    expect(await screen.findByText("disk exploded")).toBeTruthy();
  });

  it("covers AE2: a refused delete of a pinned session shows the refusal and keeps the row", async () => {
    api([summary("s1", { pinned: true })], (_path, method) =>
      method === "DELETE"
        ? { status: 409, body: { error: "pinned", message: "session s1 is pinned; unpin it first" } }
        : null,
    );
    renderRoute("/sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await screen.findByText("session s1 is pinned; unpin it first")).toBeTruthy();
    expect(screen.getAllByRole("row", { hidden: true })).toHaveLength(2);
  });

  it("a_row_has_a_rename_button_before_delete", async () => {
    api([summary("s1")]);
    renderRoute("/sessions");
    await screen.findByText("s1");
    const row = screen.getAllByRole("row")[1];
    const order = Array.from(row.querySelectorAll("[aria-label]")).map((e) => e.getAttribute("aria-label"));
    expect(order).toEqual(["Pin", "Download", "Rename", "Delete"]);
  });

  it("a_named_session_shows_its_name_as_the_link_and_its_id_beside_the_time", async () => {
    api([summary("s1", { name: "After belt swap" })]);
    renderRoute("/sessions");
    const link = await screen.findByRole("link", { name: "After belt swap" });
    expect(link.getAttribute("href")).toMatch(/\/sessions\/s1$/);
    expect(link.className).not.toContain("font-mono");
    const id = screen.getByText("s1");
    expect(id.className).toContain("font-mono");
    expect(id.parentElement?.textContent).toContain("s1");
    expect(id.parentElement?.textContent).toContain("2026");
  });

  it("an_unnamed_session_looks_as_before", async () => {
    api([summary("s1")]);
    renderRoute("/sessions");
    const link = await screen.findByRole("link", { name: "s1" });
    expect(link.className).toContain("font-mono");
    expect(screen.getAllByText("s1")).toHaveLength(1);
  });

  it("markup_in_a_name_renders_as_text", async () => {
    api([summary("s1", { name: "<b>x</b>" })]);
    renderRoute("/sessions");
    expect(await screen.findByText("<b>x</b>")).toBeTruthy();
    expect(document.querySelector("b")).toBeNull();
  });

  it("clicking_rename_opens_the_dialog_for_that_row", async () => {
    api([summary("s1"), summary("s2", { name: "Second" })]);
    renderRoute("/sessions");
    await screen.findByText("Second");
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[1]);
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Second");
  });

  it("reopening_rename_starts_with_the_current_name", async () => {
    api([summary("s1"), summary("s2")]);
    renderRoute("/sessions");
    await screen.findByText("s1");
    const input = () => screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]);
    await screen.findByRole("dialog");
    fireEvent.change(input(), { target: { value: "foo" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[0]);
    await screen.findByRole("dialog");
    expect(input().value).toBe("");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input(), { target: { value: "bar" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getAllByRole("button", { name: "Rename" })[1]);
    await screen.findByRole("dialog");
    expect(input().value).toBe("");
  });

  it("sends no DELETE when the confirmation is cancelled", async () => {
    const calls = api([summary("s1")]);
    renderRoute("/sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });

  it("explains a daemon waiting for storage instead of showing a table", async () => {
    stubApi(({ url }) =>
      url.pathname.endsWith("/storage") || url.pathname.endsWith("/sessions")
        ? { status: 503, body: waiting }
        : { status: 404, body: { error: "not_found", message: "no" } },
    );
    renderRoute("/sessions");
    expect(await screen.findByText(/waiting for Moonraker to report where to store sessions/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("lists the sessions without a reload once the status says storage is open", async () => {
    let open = false;
    const waitingStatus: StatusResponse = { ...healthyStatus, storage: { state: "waiting" } };
    stubApi(
      ({ url }) =>
        open
          ? url.pathname.endsWith("/sessions")
            ? { body: { sessions: [summary("s1")] } }
            : { body: usage }
          : { status: 503, body: waiting },
      () => ({ body: open ? healthyStatus : waitingStatus }),
    );
    const { client } = renderRoute("/sessions");
    expect(await screen.findByText(/waiting for Moonraker to report where to store sessions/)).toBeTruthy();
    open = true;
    await client.invalidateQueries({ queryKey: queryKeys.status });
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(screen.queryByText(/waiting for Moonraker to report/)).toBeNull();
  });

  it("recovers when the first status answer already says storage is open", async () => {
    let first = true;
    const calls = stubApi(({ url }) => {
      if (url.pathname.endsWith("/sessions")) {
        if (first) {
          first = false;
          return { status: 503, body: waiting };
        }
        return { body: { sessions: [summary("s1")] } };
      }
      if (url.pathname.endsWith("/settings")) return { status: 404, body: { error: "not_found", message: "no" } };
      return { body: usage };
    });
    renderRoute("/sessions");
    expect(await screen.findByRole("table")).toBeTruthy();
    expect(calls.filter((c) => c.url.pathname.endsWith("/sessions")).length).toBeGreaterThan(1);
  });

  it("does not fetch again a list that failed with another error code", async () => {
    const calls = stubApi(({ url }) =>
      url.pathname.endsWith("/sessions")
        ? { status: 500, body: { error: "internal", message: "disk on fire" } }
        : url.pathname.endsWith("/settings")
          ? { status: 404, body: { error: "not_found", message: "no" } }
          : { body: usage },
    );
    renderRoute("/sessions");
    expect(await screen.findByText("disk on fire")).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.filter((c) => c.url.pathname.endsWith("/sessions"))).toHaveLength(1);
  });

  it("shows loading, then an empty list with an Import action", async () => {
    api([]);
    renderRoute("/sessions");
    expect(await screen.findByText("Loading sessions…")).toBeTruthy();
    expect(await screen.findByText("No sessions yet.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Import a CSV" })).toBeTruthy();
  });

  it("shows a list failure with its message and a retry that fetches again", async () => {
    let fail = true;
    const calls = api([summary("s1")], (path) =>
      path === "sessions" && fail ? { status: 500, body: { error: "internal", message: "listing broke" } } : null,
    );
    renderRoute("/sessions");
    expect(await screen.findByText("listing broke")).toBeTruthy();
    fail = false;
    const before = calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("s1")).toBeTruthy();
    expect(calls.length).toBeGreaterThan(before);
  });

  it("shows every storage figure and a bar of used plus reserved against the cap", async () => {
    api();
    renderRoute("/sessions");
    const region = await screen.findByRole("region", { name: "Storage use" });
    expect(region.textContent).toContain("1.6 GiB of 2 GiB used");
    expect(region.textContent).toContain("12 sessions");
    expect(region.textContent).toContain("100 MiB");
    expect(region.textContent).toContain("500 MiB");
    expect(region.textContent).toContain("10 GiB");
    expect(within(region).getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      String(usage.used_bytes + usage.reserved_bytes),
    );
  });

  it("puts the storage use under the list of sessions", async () => {
    api();
    renderRoute("/sessions");
    const table = await screen.findByRole("table");
    const storage = await screen.findByRole("region", { name: "Storage use" });
    expect(table.compareDocumentPosition(storage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("labels each storage figure", async () => {
    api();
    renderRoute("/sessions");
    const region = await screen.findByRole("region", { name: "Storage use" });
    for (const label of ["Stored", "Reserved", "Pinned", "Free disk"]) {
      expect(within(region).getByText(label)).toBeTruthy();
    }
  });

  it("explains in the tooltip what pinning does", async () => {
    api([summary("s1")]);
    renderRoute("/sessions");
    fireEvent.focus(await screen.findByRole("button", { name: "Pin" }));
    expect(await screen.findByText(/Never delete this session/)).toBeTruthy();
  });
});
