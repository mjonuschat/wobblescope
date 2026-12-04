import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ActivityIcon, FlaskConicalIcon, FolderClockIcon, PrinterIcon } from "lucide-react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ThemeProvider } from "../ThemeProvider";
import { AppShell } from "./AppShell";
import type { NavEntry, ProductBranding } from "./types";

const THEME_KEY = "shell-test-theme";

const product: ProductBranding = {
  name: "Testscope",
  logoLight: "/light.svg",
  logoDark: "/dark.svg",
  mark: "/mark.svg",
  homeTo: "/",
};

type ShellProps = Partial<Omit<Parameters<typeof AppShell>[0], "children" | "product">>;

const PATHS = ["/", "/run/shaper", "/run/belts", "/sessions", "/results/abc", "/tune/manual", "/tune/guided"];

function renderShell(path: string, shell: ShellProps & { nav: NavEntry[] }) {
  const root = createRootRoute({
    component: () => (
      <AppShell product={product} {...shell}>
        <span data-testid="marker" />
        <Outlet />
      </AppShell>
    ),
  });
  const routes = PATHS.map((to) => createRoute({ getParentRoute: () => root, path: to, component: () => null }));
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(
    <ThemeProvider storageKey={THEME_KEY}>
      <RouterProvider router={router} />
    </ThemeProvider>,
  );
  return router;
}

const measure: NavEntry[] = [
  {
    to: "/run/shaper",
    label: "Measure",
    icon: FlaskConicalIcon,
    children: [
      { to: "/run/shaper", label: "Input shaper", icon: ActivityIcon },
      { to: "/run/belts", label: "Belts", icon: ActivityIcon },
    ],
  },
];

describe("the app shell", () => {
  beforeEach(() => window.localStorage.removeItem(THEME_KEY));
  afterEach(cleanup);

  it("highlights_only_the_open_child_of_a_parent_with_children", async () => {
    renderShell("/run/belts", { nav: measure });
    const belts = await screen.findByRole("link", { name: "Belts" });
    expect(belts.hasAttribute("data-active")).toBe(true);
    expect(screen.getByRole("link", { name: "Measure" }).hasAttribute("data-active")).toBe(false);
  });

  it("highlights_a_page_without_children_and_honours_activeMatch", async () => {
    const nav: NavEntry[] = [
      { to: "/sessions", label: "History", icon: FolderClockIcon, activeMatch: /\/(sessions|results)(\/|$)/ },
    ];
    renderShell("/results/abc", { nav });
    const history = await screen.findByRole("link", { name: "History" });
    expect(history.hasAttribute("data-active")).toBe(true);
  });

  it("renders_no_sub_menu_when_all_children_are_filtered_out", async () => {
    renderShell("/", { nav: [{ to: "/run/shaper", label: "Measure", icon: FlaskConicalIcon, children: [] }] });
    await screen.findByRole("link", { name: "Measure" });
    expect(screen.queryByRole("list", { name: "Measure pages" })).toBeNull();
  });

  it("closes_the_mobile_menu_when_the_path_changes", async () => {
    const router = renderShell("/", { nav: measure });
    await screen.findByRole("link", { name: "Measure" });
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    act(() => router.history.push("/run/belts"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does_not_remount_main_between_paths_with_the_same_page_key", async () => {
    const pageKey = (path: string) => (path === "/sessions" || path === "/results/abc" ? "history" : path);
    const router = renderShell("/sessions", { nav: [], pageKey });
    const marker = await screen.findByTestId("marker");
    act(() => router.history.push("/results/abc"));
    expect(screen.getByTestId("marker")).toBe(marker);
    act(() => router.history.push("/run/belts"));
    expect(screen.getByTestId("marker")).not.toBe(marker);
  });

  it("reproduces_the_foci_tune_sidebar", async () => {
    const nav: NavEntry[] = [
      { to: "/", label: "Printer", icon: PrinterIcon },
      {
        to: "/tune/manual",
        label: "Tune",
        icon: ActivityIcon,
        children: [
          { to: "/tune/manual", label: "Manual", icon: ActivityIcon },
          { to: "/tune/guided", label: "Guided", icon: ActivityIcon },
        ],
      },
      { to: "/sessions", label: "Sessions", icon: FolderClockIcon },
    ];
    renderShell("/", { nav, sidebarFooter: <p>Version 1.2.3</p> });
    for (const name of ["Printer", "Tune", "Manual", "Guided", "Sessions"]) {
      expect(await screen.findByRole("link", { name })).toBeTruthy();
    }
    expect(screen.getByText("Version 1.2.3")).toBeTruthy();
  });

  it("shows_the_dark_logo_in_dark_mode", async () => {
    window.localStorage.setItem(THEME_KEY, "dark");
    renderShell("/", { nav: [] });
    await screen.findByTestId("marker");
    const logo = document.querySelector("img.hidden");
    expect(logo?.getAttribute("src")).toBe("/dark.svg");
  });
});
