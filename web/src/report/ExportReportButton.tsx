import { ChevronDownIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@mjonuschat/ui-kit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@mjonuschat/ui-kit/ui/dropdown-menu";

import type { ReportFormat } from "./fileName";
import { buildReport, type ReportInput } from "./reportData";

/** A menu of PNG and PDF, that builds and downloads a report of `input`. Disabled while not ready or exporting. */
export function ExportReportButton({ input }: { input: Omit<ReportInput, "exportedAt"> | null }) {
  const [busy, setBusy] = useState(false);

  async function choose(format: ReportFormat) {
    if (!input || busy) return;
    setBusy(true);
    try {
      const exportedAt = new Date();
      const data = buildReport({ ...input, exportedAt });
      const { exportReport } = await import("@/report/exportReport");
      await exportReport(data, format, exportedAt);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="outline" disabled={input === null || busy} />}>
        Export report
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => void choose("png")}>PNG image</DropdownMenuItem>
        <DropdownMenuItem onClick={() => void choose("pdf")}>PDF document</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
