import { afterEach, describe, expect, it, vi } from "vitest";
import { noFlashScript } from "./noFlashScript";

const script = noFlashScript("k");

function run(stored: string | null, prefersDark: boolean, storageThrows = false) {
  document.documentElement.className = "";
  document.documentElement.style.colorScheme = "";
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    if (storageThrows) throw new Error("denied");
    return stored;
  });
  window.matchMedia = ((query: string) => ({
    matches: prefersDark,
    media: query,
  })) as unknown as typeof window.matchMedia;
  new Function(script)();
}

afterEach(() => vi.restoreAllMocks());

describe("noFlashScript", () => {
  it("reads the given storage key", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    run(null, false);
    expect(getItem).toHaveBeenCalledWith("k");
  });

  it("applies a stored mode over the system preference", () => {
    run("light", true);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    run("dark", false);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("dark");
  });

  it("falls back to the system preference when nothing is stored", () => {
    run(null, true);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    run(null, false);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("does not throw when localStorage is unavailable", () => {
    expect(() => run(null, true, true)).not.toThrow();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
