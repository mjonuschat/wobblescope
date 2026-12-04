import { useRouter, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { toast } from "sonner";

import { Toaster } from "@/components/ui/sonner";
import { SidebarProvider } from "@/components/ui/sidebar";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useTheme } from "../ThemeProvider";
import { MobileNav } from "./MobileNav";
import { ShellHeader } from "./ShellHeader";
import { SidebarNav } from "./SidebarNav";
import type { NavEntry, ProductBranding } from "./types";

type Props = {
  product: ProductBranding;
  nav: NavEntry[];
  headerContent?: ReactNode;
  banner?: ReactNode;
  sidebarFooter?: ReactNode;
  /** Paths with the same key share one mounted page, so the page animates in only when the key changes. */
  pageKey?: (path: string) => string;
  children: ReactNode;
};

/** The header, sidebar, mobile menu, animated page area and toasts around a product's pages. */
export function AppShell({ product, nav, headerContent, banner, sidebarFooter, pageKey, children }: Props) {
  const { resolved } = useTheme();
  const path = useRouterState({ select: (state) => state.location.pathname });
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onResolved", ({ pathChanged }) => {
        if (pathChanged) toast.dismiss();
      }),
    [router],
  );
  return (
    <TooltipProvider delay={0}>
      <SidebarProvider className="min-h-screen flex-col [--header-height:--spacing(14)]">
        <ShellHeader product={product} mobileNav={<MobileNav key={path} nav={nav} footer={sidebarFooter} />}>
          {headerContent}
        </ShellHeader>
        <div className="flex flex-1">
          <SidebarNav nav={nav} footer={sidebarFooter} />
          <div className="min-w-0 flex-1">
            {banner}
            <main
              key={pageKey ? pageKey(path) : path}
              className="animate-in p-4 duration-200 md:p-6 fade-in-0 slide-in-from-bottom-1"
            >
              {children}
            </main>
          </div>
        </div>
        <Toaster theme={resolved} position="bottom-right" offset={{ bottom: 88, right: 24 }} />
      </SidebarProvider>
    </TooltipProvider>
  );
}
