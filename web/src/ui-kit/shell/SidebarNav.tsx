import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
} from "@/components/ui/sidebar";
import type { NavEntry } from "./types";

type Props = { nav: NavEntry[]; footer?: ReactNode };

/** The links and the footer, shared by the desktop sidebar and the mobile menu. */
export function NavContent({ nav, footer }: Props) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  return (
    <>
      <SidebarContent>
        <SidebarGroup>
          <nav aria-label="Pages">
            <SidebarMenu>
              {nav.map(({ to, label, icon: Icon, children, activeMatch }) => (
                <SidebarMenuItem key={label}>
                  <SidebarMenuButton
                    isActive={activeMatch ? activeMatch.test(path) : undefined}
                    render={
                      <Link
                        to={to}
                        activeOptions={{ exact: to === "/" }}
                        // A page with sub-pages leaves the highlight to the one that is open.
                        activeProps={children ? undefined : { "data-active": true }}
                      />
                    }
                  >
                    <Icon />
                    <span>{label}</span>
                  </SidebarMenuButton>
                  {children && children.length > 0 && (
                    <SidebarMenuSub aria-label={`${label} pages`}>
                      {children.map((child) => (
                        <SidebarMenuSubItem key={child.to}>
                          <SidebarMenuSubButton render={<Link to={child.to} activeProps={{ "data-active": true }} />}>
                            <child.icon />
                            <span>{child.label}</span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </nav>
        </SidebarGroup>
      </SidebarContent>
      {footer && <SidebarFooter>{footer}</SidebarFooter>}
    </>
  );
}

/** The page links, in a column beside the page from the `md` breakpoint up. */
export function SidebarNav({ nav, footer }: Props) {
  return (
    <Sidebar
      collapsible="none"
      className="sticky top-(--header-height) hidden h-[calc(100svh-var(--header-height))] shrink-0 border-r md:flex"
    >
      <NavContent nav={nav} footer={footer} />
    </Sidebar>
  );
}
