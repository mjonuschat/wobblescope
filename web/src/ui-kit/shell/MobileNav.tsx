import { MenuIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { NavContent } from "./SidebarNav";
import type { NavEntry } from "./types";

/**
 * Below `md` the sidebar does not fit beside a page, so its links open from a menu button in the header.
 * The caller keys it by the path, so a new page remounts it closed.
 */
export function MobileNav({ nav, footer }: { nav: NavEntry[]; footer?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger render={<Button variant="ghost" size="icon" aria-label="Open menu" className="md:hidden" />}>
        <MenuIcon />
      </SheetTrigger>
      <SheetContent side="left" showCloseButton={false} className="w-72 bg-sidebar p-0 text-sidebar-foreground">
        <SheetTitle className="sr-only">Pages</SheetTitle>
        <NavContent nav={nav} footer={footer} />
      </SheetContent>
    </Sheet>
  );
}
