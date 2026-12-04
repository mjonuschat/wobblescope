import { LoaderCircleIcon, OctagonAlertIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@mjonuschat/ui-kit/ui/tooltip";
import { CONFIRM_WINDOW_MS, useConfirmClick } from "@/lib/confirm";
import { useStatus, useStopPrinter } from "@/lib/api/queries";
import { cn } from "@mjonuschat/ui-kit/lib/utils";

export function homedTone(axes: string | null | undefined): "full" | "partial" | "none" {
  if (!axes) return "none";
  return ["x", "y", "z"].every((a) => axes.includes(a)) ? "full" : "partial";
}

/** How long "Stop sent" stays when Klipper is never seen going down, so a stop that did nothing does not leave it up. */
export const STOP_NOTICE_MS = 15_000;

export function PrinterControls() {
  const status = useStatus();
  const klippyReady = status.data?.moonraker.state === "connected" && status.data.klippy.state === "ready";
  const stop = useStopPrinter();
  const confirm = useConfirmClick(() => stop.mutate());

  // "Stop sent" is about the shutdown it caused, so it goes when Klipper is back.
  const { reset: resetStop } = stop;
  const wentDown = useRef(false);
  useEffect(() => {
    if (!stop.isSuccess) {
      wentDown.current = false;
      return;
    }
    if (!klippyReady) {
      wentDown.current = true;
      return;
    }
    if (wentDown.current) {
      resetStop();
      return;
    }
    const timer = setTimeout(resetStop, STOP_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [stop.isSuccess, klippyReady, resetStop]);

  const stopping = stop.isPending;
  const stopLabel = stopping ? "Stopping printer" : confirm.armed ? "Press again to stop printer" : "Stop printer";

  return (
    <div className="ml-auto flex items-center gap-3">
      {stop.isError && <span className="text-destructive">{stop.error.message}</span>}
      {stop.isSuccess && <span className="font-mono text-destructive">Stop sent</span>}
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={stopLabel}
              aria-pressed={confirm.armed}
              disabled={stopping}
              onClick={confirm.click}
              className={cn(
                "flex h-9 items-center rounded-md border px-2 transition-colors focus-visible:outline-2 disabled:opacity-50",
                confirm.armed
                  ? "border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  : "text-destructive hover:bg-accent",
              )}
            />
          }
        >
          {stopping ? <LoaderCircleIcon className="size-5 animate-spin" /> : <OctagonAlertIcon className="size-5" />}
        </TooltipTrigger>
        <TooltipContent side="bottom" align="end">
          {confirm.armed
            ? `Click again within ${CONFIRM_WINDOW_MS / 1000} seconds to stop.`
            : "Emergency stop. Click twice to confirm."}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
