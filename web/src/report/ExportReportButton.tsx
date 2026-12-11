import { FileChartLineIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@mjonuschat/ui-kit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@mjonuschat/ui-kit/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@mjonuschat/ui-kit/ui/tooltip";

import { buildAxesMapReport, type AxesMapReportInput } from "./axesMapData";
import { buildBeltsReport, type BeltsReportInput } from "./beltsData";
import type { ReportSource } from "./exportReport";
import type { ReportFormat } from "./fileName";
import { buildReport, type ReportInput } from "./reportData";
import { buildVibrationsReport, type VibrationsReportInput } from "./vibrationsData";

/** The idle accessible name of both report export menus. */
const EXPORT_LABEL = "Export report";

/** A menu of PNG and PDF that downloads a report through `run`. Disabled while not ready or exporting. */
export function ExportMenu({
  disabled,
  label,
  reason,
  run,
}: {
  disabled: boolean;
  /** The button's accessible name when it is idle. */
  label: string;
  /** Why the menu is disabled, shown in its tooltip in place of `label` while it applies. */
  reason?: string | null;
  run: (format: ReportFormat, onProgress: (text: string) => void) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);

  async function choose(format: ReportFormat) {
    if (busy) return;
    setBusy(true);
    try {
      await run(format, setProgress);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const text = busy && progress ? progress : label;
  const tooltip = disabled && !busy && reason ? reason : text;
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button type="button" variant="outline" size="icon" aria-label={text} disabled={disabled || busy} />
            }
          >
            <FileChartLineIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => void choose("png")}>PNG image</DropdownMenuItem>
            <DropdownMenuItem onClick={() => void choose("pdf")}>PDF document</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

/** A menu of PNG and PDF, that builds and downloads a report of `input`. Disabled while not ready or exporting. */
export function ExportReportButton({
  input,
  source,
  reason,
}: {
  input: Omit<ReportInput, "exportedAt"> | null;
  source: ReportSource;
  /** Why `input` is null, shown in the button's tooltip while it applies. */
  reason?: string | null;
}) {
  async function run(format: ReportFormat, onProgress: (text: string) => void) {
    if (!input) return;
    const exportedAt = new Date();
    const data = buildReport({ ...input, exportedAt });
    const { exportReport } = await import("@/report/exportReport");
    await exportReport(data, format, exportedAt, source, onProgress);
  }

  return <ExportMenu disabled={input === null} label={EXPORT_LABEL} reason={reason} run={run} />;
}

/** A menu of PNG and PDF, that builds and downloads a belts comparison report. Disabled while not ready or exporting. */
export function ExportBeltsReportButton({ input }: { input: Omit<BeltsReportInput, "exportedAt"> | null }) {
  async function run(format: ReportFormat, onProgress: (text: string) => void) {
    if (!input) return;
    const exportedAt = new Date();
    const data = buildBeltsReport({ ...input, exportedAt });
    const { exportBeltsReport } = await import("@/report/exportReport");
    await exportBeltsReport(data, format, exportedAt, onProgress);
  }

  return <ExportMenu disabled={input === null} label={EXPORT_LABEL} run={run} />;
}

/** A menu of PNG and PDF, that builds and downloads an axes map report. Disabled while not ready or exporting. */
export function ExportAxesMapReportButton({ input }: { input: Omit<AxesMapReportInput, "exportedAt"> | null }) {
  async function run(format: ReportFormat, onProgress: (text: string) => void) {
    if (!input) return;
    const exportedAt = new Date();
    const data = buildAxesMapReport({ ...input, exportedAt });
    const { exportAxesMapReport } = await import("@/report/exportReport");
    await exportAxesMapReport(data, format, exportedAt, onProgress);
  }

  return <ExportMenu disabled={input === null} label={EXPORT_LABEL} run={run} />;
}

/** A menu of PNG and PDF, that builds and downloads a vibrations profile report. Disabled while not ready or exporting. */
export function ExportVibrationsReportButton({ input }: { input: Omit<VibrationsReportInput, "exportedAt"> | null }) {
  async function run(format: ReportFormat, onProgress: (text: string) => void) {
    if (!input) return;
    const exportedAt = new Date();
    const data = buildVibrationsReport({ ...input, exportedAt });
    const { exportVibrationsReport } = await import("@/report/exportReport");
    await exportVibrationsReport(data, format, exportedAt, onProgress);
  }

  return <ExportMenu disabled={input === null} label={EXPORT_LABEL} run={run} />;
}
