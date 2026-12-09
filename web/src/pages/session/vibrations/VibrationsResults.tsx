import { type ReactNode, useState } from "react";

import { useVibrations } from "@/analysis/useVibrations";
import { Alert } from "@mjonuschat/ui-kit/Alert";
import { Panel } from "@mjonuschat/ui-kit/Panel";
import { Waiting } from "@/components/Waiting";
import { ExportVibrationsReportButton } from "@/report/ExportReportButton";
import { Tabs, TabsList, TabsTrigger } from "@mjonuschat/ui-kit/ui/tabs";
import { chipLabel } from "@/lib/format";
import type { SessionMeta } from "@/lib/generated/SessionMeta";

import type { Header } from "../SessionResults";
import { MaxFrequencyPicker } from "./MaxFrequencyPicker";
import { MAX_FREQUENCIES, setMaxFrequency, useMaxFrequency } from "./maxFrequency";
import { VibrationsSummary } from "./VibrationsSummary";
import { VibrationsView } from "./VibrationsView";
import { aboveRangeWarning } from "./vibrationsOptions";
import { vibrationsProgress } from "./vibrationsProgress";

/** The value of the tab that combines the chips. No chip is named like this. */
const ALL_CHIPS = "\u0000all-chips";

function IncompleteRun({ meta }: { meta: SessionMeta }) {
  const reason =
    meta.outcome === "Complete"
      ? null
      : "Incomplete" in meta.outcome
        ? meta.outcome.Incomplete.reason
        : meta.outcome.Failed.reason;
  const progress = vibrationsProgress(meta);
  return (
    <Panel title="Vibrations profile">
      <p role="status" className="text-sm">
        The run did not finish, so there is no profile to show.
      </p>
      {progress && <p className="text-sm">{progress}</p>}
      {reason && <p className="text-sm text-muted-foreground">{`Reason: ${reason}`}</p>}
    </Panel>
  );
}

export function VibrationsResults({ id, meta, header }: { id: string; meta: SessionMeta; header: Header }) {
  const complete = meta.outcome === "Complete";
  const [selected, setSelected] = useState(ALL_CHIPS);
  const [includeExcluded, setIncludeExcluded] = useState(false);
  const maxFreq = useMaxFrequency();
  const query = useVibrations({ sessionId: id, meta, maxFreq, includeExcluded, enabled: complete });

  if (!complete) {
    return (
      <div className="space-y-4">
        {header(null)}
        <IncompleteRun meta={meta} />
      </div>
    );
  }

  const data = query.data;
  const chips = data ? data.per_chip.map((c) => c.chip) : [];
  // The combined result covers only chips with a result that are not excluded; the export names those.
  const included = data ? data.per_chip.filter((c) => c.result !== null && c.excluded === null).map((c) => c.chip) : [];
  const tab = chips.includes(selected) ? selected : ALL_CHIPS;
  const shown = data
    ? tab === ALL_CHIPS
      ? data.worst_case
      : (data.per_chip.find((c) => c.chip === tab)?.result ?? null)
    : null;
  const aboveRange = shown
    ? aboveRangeWarning(shown.above_range_share, maxFreq, MAX_FREQUENCIES[MAX_FREQUENCIES.length - 1])
    : null;
  const summary: ReactNode = (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        {data && (
          <Tabs value={tab} onValueChange={setSelected}>
            <TabsList variant="line">
              <TabsTrigger value={ALL_CHIPS} className="after:bg-primary">
                All chips
              </TabsTrigger>
              {chips.map((name) => (
                <TabsTrigger key={name} value={name} className="after:bg-primary">
                  {chipLabel(name)}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
        <div className="ml-auto flex items-center gap-2">
          <ExportVibrationsReportButton
            input={
              shown
                ? { meta, result: shown, chips: included, shownChip: tab === ALL_CHIPS ? null : tab, maxFreq }
                : null
            }
          />
          <MaxFrequencyPicker value={maxFreq} onChange={setMaxFrequency} />
        </div>
      </div>
      {aboveRange && (
        <Alert tone="warning" variant="inline">
          {aboveRange}
        </Alert>
      )}
      {shown && <VibrationsSummary result={shown} />}
    </div>
  );

  return (
    <div className="space-y-4">
      {header(null, summary)}
      {query.isPending ? (
        <Waiting>Profiling the vibrations…</Waiting>
      ) : query.isError ? (
        <p role="alert" className="rounded-lg border border-destructive p-4 text-sm text-destructive">
          The vibrations analysis failed: {query.error.message}
        </p>
      ) : (
        <VibrationsView
          perChip={query.data.per_chip}
          combined={query.data.worst_case}
          chip={tab === ALL_CHIPS ? null : tab}
          kinematics={meta.vibrations_run?.kinematics ?? ""}
          angularStep={meta.vibrations_run?.angular_step ?? null}
          maxFreq={maxFreq}
          onInclude={() => setIncludeExcluded(true)}
        />
      )}
    </div>
  );
}
