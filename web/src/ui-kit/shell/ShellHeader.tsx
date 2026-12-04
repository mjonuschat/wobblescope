import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useTheme } from "../ThemeProvider";
import type { ProductBranding } from "./types";

type Props = { product: ProductBranding; mobileNav: ReactNode; children?: ReactNode };

/** The top bar: the menu button and logo over the sidebar column, then the product's own controls. */
export function ShellHeader({ product, mobileNav, children }: Props) {
  const { resolved } = useTheme();
  return (
    <header className="sticky top-0 z-50 flex h-(--header-height) items-center border-b bg-background text-sm">
      <div className="flex h-full shrink-0 items-center gap-1 px-2 md:w-(--sidebar-width) md:border-r md:px-4">
        {mobileNav}
        <Link to={product.homeTo} aria-label={product.name}>
          <img src={product.mark} alt={product.name} className="size-9 sm:hidden" />
          <img
            src={resolved === "dark" ? product.logoDark : product.logoLight}
            alt=""
            className="hidden h-9 w-auto sm:block md:h-11"
          />
        </Link>
      </div>
      <div className="flex min-w-0 flex-1 items-center px-3 md:px-4">{children}</div>
    </header>
  );
}
