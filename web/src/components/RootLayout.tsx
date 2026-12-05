import { Outlet } from "@tanstack/react-router";
import {
  ActivityIcon,
  AudioLinesIcon,
  ChevronsLeftRightIcon,
  CompassIcon,
  FlaskConicalIcon,
  FolderClockIcon,
  PrinterIcon,
  WavesIcon,
} from "lucide-react";

import { PrinterControls } from "@/components/PrinterControls";
import { StatusBanner } from "@/components/StatusBanner";
import { StatusDots } from "@/components/StatusDots";
import { useRecoverStorage, useSettings, useStatus } from "@/lib/api/queries";
import { parseLayout, setResultsLayout, useResultsLayout } from "@/lib/resultsLayout";
import { offersBelts, offersVibrations } from "@/pages/run/kinds";
import { PROFILE_LABELS } from "@/pages/session/SelectionControls";
import { parseProfile, PROFILES, setDefaultProfile, useDefaultProfile } from "@/pages/session/selectionStore";
import { PreferencesMenu } from "@mjonuschat/ui-kit/PreferencesMenu";
import { AppShell, type NavEntry, type ProductBranding } from "@mjonuschat/ui-kit/shell";

const layoutOptions = [
  { value: "tabs", label: "Tabs" },
  { value: "side-by-side", label: "Side by side" },
];
const profileOptions = PROFILES.map((profile) => ({ value: profile, label: PROFILE_LABELS[profile] }));

const base = import.meta.env.BASE_URL;
const product: ProductBranding = {
  name: "Wobblescope",
  logoLight: `${base}logo-light.svg`,
  logoDark: `${base}logo-dark.svg`,
  mark: `${base}favicon.svg`,
  homeTo: "/",
};

/** The History tabs share one mounted layout, so the sessions and results lists count as one page. */
export const pageKey = (path: string) => (/^\/(sessions|results)$/.test(path) ? "history" : path);

export function RootLayout() {
  useRecoverStorage();
  const defaultProfile = useDefaultProfile();
  const resultsLayout = useResultsLayout();
  const version = useStatus().data?.version;
  const kinematics = useSettings().data?.machine.kinematics;
  const beltsOffered = offersBelts(kinematics);
  const vibrationsOffered = offersVibrations(kinematics);
  const nav: NavEntry[] = [
    { to: "/", label: "Printer", icon: PrinterIcon },
    {
      to: "/run/shaper",
      label: "Measure",
      icon: FlaskConicalIcon,
      children: [
        { to: "/run/axes-map", label: "Axes map calibration", icon: CompassIcon },
        ...(beltsOffered ? [{ to: "/run/belts", label: "Belts", icon: ChevronsLeftRightIcon }] : []),
        { to: "/run/shaper", label: "Input shaper", icon: ActivityIcon },
        ...(vibrationsOffered ? [{ to: "/run/vibrations", label: "Vibrations profile", icon: WavesIcon }] : []),
        { to: "/stream", label: "Live view", icon: AudioLinesIcon },
      ],
    },
    { to: "/sessions", label: "History", icon: FolderClockIcon, activeMatch: /\/(sessions|results)(\/|$)/ },
  ];
  return (
    <AppShell
      product={product}
      nav={nav}
      banner={<StatusBanner />}
      pageKey={pageKey}
      sidebarFooter={<p className="p-2 font-mono text-sm text-muted-foreground">Version {version ?? "unknown"}</p>}
      headerContent={
        <>
          <StatusDots />
          <PrinterControls />
          <div className="ml-3">
            <PreferencesMenu
              preferences={[
                {
                  label: "Results layout",
                  value: resultsLayout,
                  options: layoutOptions,
                  onChange: (value) => setResultsLayout(parseLayout(value)),
                },
                {
                  label: "Default profile",
                  value: defaultProfile,
                  options: profileOptions,
                  onChange: (value) => setDefaultProfile(parseProfile(value)),
                },
              ]}
            />
          </div>
        </>
      }
    >
      <Outlet />
    </AppShell>
  );
}
