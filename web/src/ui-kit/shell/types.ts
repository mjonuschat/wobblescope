import type { LucideIcon } from "lucide-react";

/** One link in the shell's navigation. An entry with `children` shows them as a sub-menu. */
export type NavEntry = {
  to: string;
  label: string;
  icon: LucideIcon;
  children?: NavEntry[];
  /** Marks the entry active when the current path matches, instead of when its own route is open. */
  activeMatch?: RegExp;
};

export type ProductBranding = {
  name: string;
  /** Wide logo for the light theme. */
  logoLight: string;
  /** Wide logo for the dark theme. */
  logoDark: string;
  /** Square mark shown below the `sm` breakpoint. */
  mark: string;
  homeTo: string;
};
