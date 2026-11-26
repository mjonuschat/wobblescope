import { useNavigate } from "@tanstack/react-router";
import { SaveIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import type { AnalysisResult } from "@/analysis/protocol";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSaveResult } from "@/lib/api/queries";
import type { Axis } from "@/lib/generated/Axis";
import type { FitParams } from "@/lib/generated/FitParams";
import type { SaveRequest } from "@/lib/generated/SaveRequest";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import { ResultNameDialog } from "./ResultNameDialog";

interface Props {
  sessionId: string;
  meta: SessionMeta;
  params: FitParams;
  overrides: string[];
  /**
   * Every axis of the session with its analysis. The button waits while one is pending, and saves
   * the others when an analysis failed.
   */
  axes: { axis: Axis; result: AnalysisResult | null; failed?: boolean }[];
  /** The profile and chip the user chose with their picks; null while they are being computed. */
  selection: Selection | null;
  /** True when the selection could not be computed. */
  selectionFailed?: boolean;
}

/**
 * A button that asks for a name in a dialog and then saves every axis of the session, as the worker
 * computed them, so the daemon keeps what the user saw.
 */
export function SaveResultButton({ sessionId, meta, params, overrides, axes, selection, selectionFailed }: Props) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const save = useSaveResult();

  const body = useMemo<SaveRequest | null>(() => {
    const done = axes.flatMap(({ axis, result }) => (result ? [{ axis, result }] : []));
    const pending = axes.some(({ result, failed }) => !result && !failed);
    if (done.length === 0 || pending || selection === null) return null;
    return {
      label: null,
      // The version that computed the axes, which can differ from this app's own version.
      core_version: done[0].result.analysis.core_version,
      session_created_at: meta.created_at,
      fit_params: params,
      overrides,
      axes: done.map(({ axis, result }) => ({
        axis,
        analysis: result.analysis,
        snippets: { worst_case: null, per_chip: result.snippets.perChip },
      })),
      selection,
    };
  }, [axes, meta.created_at, overrides, params, selection]);
  // Identifies what a save would store. A second save of the same key would duplicate a result.
  const key = body ? `${sessionId}\n${JSON.stringify(body)}` : null;
  const saved = key !== null && savedKey === key;

  function close(next: boolean) {
    setOpen(next);
    if (!next) save.reset();
  }

  function submit(trimmed: string) {
    if (!body || key === null || save.isPending) return;
    save.mutate(
      { sessionId, body: { ...body, label: trimmed === "" ? null : trimmed } },
      {
        onSuccess: (summary) => {
          setSavedKey(key);
          close(false);
          toast.success(`Saved as ${trimmed === "" ? summary.id : trimmed}`, {
            action: {
              label: "Open",
              onClick: () => void navigate({ to: "/results/$rid", params: { rid: summary.id } }),
            },
          });
        },
      },
    );
  }

  const skipped = axes.filter(({ failed }) => failed).map(({ axis }) => axis);
  const partial =
    skipped.length > 0
      ? `Saves axis ${body?.axes.map((a) => a.axis).join(", ")} only: the analysis of axis ${skipped.join(", ")} failed.`
      : null;
  const unavailable = !body
    ? selectionFailed
      ? "The recommendation could not be computed."
      : "The analysis is not ready."
    : saved
      ? "This analysis is already saved."
      : null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<span />}>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Save"
            disabled={unavailable !== null}
            onClick={() => setOpen(true)}
          >
            <SaveIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">{unavailable ?? partial ?? "Save result"}</TooltipContent>
      </Tooltip>
      <ResultNameDialog
        open={open}
        onOpenChange={close}
        title="Save result"
        description="Keeps this analysis and its recordings on the printer's disk, outside the storage limit."
        submitLabel="Save"
        pending={save.isPending}
        error={save.isError ? save.error.message : null}
        onSubmit={submit}
      />
    </>
  );
}
