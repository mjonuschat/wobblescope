import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { toast } from "sonner";

import { setResultsLayout } from "@/lib/resultsLayout";
import { setDefaultProfile } from "@/pages/session/selectionStore";
import { renderRoute } from "@/test/render";
import { stubApiWithStatus } from "@/test/status";
import { stubWebSocket } from "@/test/websocket";

describe("the root layout", () => {
  beforeEach(() => stubWebSocket({ idle: true }));

  it("dismisses_toasts_when_the_path_changes_but_not_for_a_search_change", async () => {
    stubApiWithStatus(() => ({ status: 404, body: { error: "not_found", message: "no" } }));
    const { router } = renderRoute("/");
    await screen.findByRole("link", { name: "Input shaper" });
    act(() => {
      toast("A message that stays");
    });
    expect(await screen.findByText("A message that stays")).toBeTruthy();
    await act(() => router.navigate({ to: "/", search: { x: 1 } as never }));
    expect(screen.queryByText("A message that stays")).toBeTruthy();
    await act(() => router.navigate({ to: "/stream" }));
    await waitFor(() => expect(screen.queryByText("A message that stays")).toBeNull());
  });

  it("changes the default profile from the preferences menu", async () => {
    stubApiWithStatus(() => ({ status: 404, body: { error: "not_found", message: "no" } }));
    renderRoute("/");
    fireEvent.click(await screen.findByRole("button", { name: "Preferences" }));
    expect((await screen.findByRole("menuitemradio", { name: "Balanced" })).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Rethonance" }));
    expect(window.localStorage.getItem("wobblescope-default-profile")).toBe("rethonance");
    act(() => setDefaultProfile("balanced"));
    window.localStorage.clear();
  });

  it("changes the results layout from the preferences menu", async () => {
    stubApiWithStatus(() => ({ status: 404, body: { error: "not_found", message: "no" } }));
    renderRoute("/");
    fireEvent.click(await screen.findByRole("button", { name: "Preferences" }));
    expect((await screen.findByRole("menuitemradio", { name: "Side by side" })).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("menuitemradio", { name: "Tabs" }).getAttribute("aria-checked")).toBe("false");
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Tabs" }));
    expect(window.localStorage.getItem("wobblescope-results-layout")).toBe("tabs");
    act(() => setResultsLayout("side-by-side"));
    window.localStorage.clear();
  });
});
