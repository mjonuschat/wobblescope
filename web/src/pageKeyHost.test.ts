import { expect, it } from "vitest";

import { pageKey } from "./components/RootLayout";

it("sessions_and_results_share_a_page_key_distinct_from_stream", () => {
  expect(pageKey("/sessions")).toBe(pageKey("/results"));
  expect(pageKey("/sessions")).not.toBe(pageKey("/stream"));
});
