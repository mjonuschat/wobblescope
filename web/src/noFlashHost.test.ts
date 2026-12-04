import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { noFlashScript } from "@mjonuschat/ui-kit/noFlashScript";

describe("no-flash theme script", () => {
  it("index_html_inlines_the_kit_script_for_the_provider_key", () => {
    const html = readFileSync(path.resolve(import.meta.dirname, "../index.html"), "utf8");
    const main = readFileSync(path.resolve(import.meta.dirname, "main.tsx"), "utf8");
    const key = /storageKey="([^"]+)"/.exec(main)?.[1] ?? "";
    const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(key).not.toBe("");
    expect(script.trim()).toBe(noFlashScript(key));
  });
});
