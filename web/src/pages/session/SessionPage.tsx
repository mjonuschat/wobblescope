import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon, DownloadIcon } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@mjonuschat/ui-kit/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@mjonuschat/ui-kit/ui/tooltip";
import { sessionDownloadUrl } from "@/lib/api/endpoints";
import { useSession } from "@/lib/api/queries";
import { useResultsLayout } from "@/lib/resultsLayout";

import { sessionAxes } from "./axes";
import { SessionResults } from "./SessionResults";
import { PageHeader } from "@mjonuschat/ui-kit/PageHeader";
import { Panel } from "@mjonuschat/ui-kit/Panel";

export function SessionPage({ id }: { id: string }) {
  // The Save button belongs to the analysis, which lives below. It is drawn into the page header, left of Download.
  const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null);
  // Both axes side by side need more room than the page's usual width.
  const session = useSession(id).data;
  const wide =
    useResultsLayout() === "side-by-side" && session?.summary.kind === "axes" && sessionAxes(session.meta).length >= 2;
  return (
    <div className={`mx-auto space-y-6 ${wide ? "max-w-[1600px]" : "max-w-5xl"}`}>
      <PageHeader
        title={session?.summary.name ?? id}
        mono={!session?.summary.name}
        leading={
          <Button
            render={<Link to="/sessions" />}
            nativeButton={false}
            variant="outline"
            size="icon"
            aria-label="Back to sessions"
          >
            <ArrowLeftIcon />
          </Button>
        }
        actions={
          <>
            <span ref={setSaveSlot} className="contents" />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    render={<a href={sessionDownloadUrl(id)} download />}
                    nativeButton={false}
                    variant="outline"
                    size="icon"
                    aria-label="Download"
                  />
                }
              >
                <DownloadIcon />
              </TooltipTrigger>
              <TooltipContent side="bottom">Download session</TooltipContent>
            </Tooltip>
          </>
        }
      />
      {session?.summary.name ? <p className="font-mono text-sm text-muted-foreground">{id}</p> : null}
      <SessionResults
        id={id}
        header={(save, summary) => (
          <>
            {save && saveSlot ? createPortal(save, saveSlot) : null}
            {summary ? <Panel title="Result">{summary}</Panel> : null}
          </>
        )}
      />
    </div>
  );
}
