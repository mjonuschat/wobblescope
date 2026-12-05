import { QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { createQueryClient } from "@/lib/api/queries";
import type { Summary } from "@/lib/generated/Summary";
import { stubApi } from "@/test/http";
import { summary } from "@/test/summaries";

import { RenameSessionDialog } from "./RenameSessionDialog";

function open(session: Summary, handler: Parameters<typeof stubApi>[0] = () => ({ body: summary(session.id) })) {
  const calls = stubApi(handler);
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RenameSessionDialog session={session} onClose={onClose} />
    </QueryClientProvider>,
  );
  return { calls, onClose };
}

const input = () => screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement;
const save = () => screen.getByRole("button", { name: "Save" }) as HTMLButtonElement;

describe("the rename dialog", () => {
  it("the_input_starts_with_the_current_name_and_is_empty_without_one", () => {
    open(summary("s1", { name: "After belt swap" }));
    expect(input().value).toBe("After belt swap");
  });

  it("the_input_is_empty_without_a_name", () => {
    open(summary("s1"));
    expect(input().value).toBe("");
  });

  it("the_input_stops_at_80_characters", () => {
    open(summary("s1"));
    expect(input().getAttribute("maxlength")).toBe("80");
  });

  it("shows_the_help_line", () => {
    open(summary("s1"));
    expect(screen.getByText("Leave empty to show the session id")).toBeTruthy();
  });

  it("save_is_disabled_until_the_name_changes", () => {
    open(summary("s1", { name: "Old" }));
    expect(save().disabled).toBe(true);
    fireEvent.change(input(), { target: { value: "New" } });
    expect(save().disabled).toBe(false);
    fireEvent.change(input(), { target: { value: "Old" } });
    expect(save().disabled).toBe(true);
  });

  it("save_sends_the_new_name_and_closes", async () => {
    const { calls, onClose } = open(summary("s1"));
    fireEvent.change(input(), { target: { value: "After belt swap" } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls[0].method).toBe("PUT");
    expect(calls[0].url.pathname).toMatch(/\/sessions\/s1\/name$/);
    expect(calls[0].body).toBe('{"name":"After belt swap"}');
  });

  it("an_empty_input_sends_null", async () => {
    const { calls, onClose } = open(summary("s1", { name: "Old" }));
    fireEvent.change(input(), { target: { value: "" } });
    fireEvent.click(save());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(calls[0].body).toBe('{"name":null}');
  });

  it("cancel_closes_without_a_request", () => {
    const { calls, onClose } = open(summary("s1", { name: "Old" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(calls).toHaveLength(0);
  });

  it("a_failed_save_shows_the_error_and_keeps_the_dialog_open", async () => {
    const { onClose } = open(summary("s1"), () => ({
      status: 500,
      body: { error: "internal", message: "disk exploded" },
    }));
    fireEvent.change(input(), { target: { value: "x" } });
    fireEvent.click(save());
    expect(await screen.findByText("disk exploded")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
