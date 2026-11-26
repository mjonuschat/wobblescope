import { useState } from "react";

import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { chipLabel } from "@/lib/format";
import type { Selection } from "@/lib/generated/Selection";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { AnalysisResult } from "@/analysis/protocol";

import { ChipResult } from "./ChipResult";
import { CombinedResult } from "./CombinedResult";
import { EligibilityPanel } from "./EligibilityPanel";
import { RecommendationCard } from "./RecommendationCard";
import { type SpectrogramSource, SpectrogramPanel } from "./SpectrogramPanel";
import { effectiveSettings } from "./fit";
import { axisSelectionOf, selectedRecommendation } from "./selectedRecommendation";

const ALL_CHIPS = "*all-chips*";

/** True in the dev server when the URL asks for fake data, so the combined view can be looked at. */
const previewing = () => import.meta.env.DEV && /[?&]preview=/.test(window.location.hash);

interface Props {
  result: AnalysisResult;
  meta: SessionMeta;
  overrides: string[];
  /** Where the samples come from, for the spectrogram. */
  source: SpectrogramSource;
  /** The recommendation to show; null until the first one is computed. */
  selection: Selection | null;
  /** True while an analysis or the selection is being computed. */
  pending: boolean;
  /** True when the selection could not be computed. */
  selectionFailed?: boolean;
  onOverridesChange?: (overrides: string[]) => void;
  readOnly?: boolean;
}

export function AxisResults({
  result,
  meta,
  overrides,
  source,
  selection,
  pending,
  selectionFailed,
  onOverridesChange,
  readOnly,
}: Props) {
  const { analysis, snippets } = result;
  const axisSelection = axisSelectionOf(selection, source.axis, pending);
  const settings = effectiveSettings(analysis);
  const maxFreq = settings?.max_freq ?? 200;
  // The chip whose chart and table show. A name that is not in this axis's analysis gives way to the first.
  const [chipName, setChipName] = useState<string | null>(null);
  const shownIndex = Math.max(
    0,
    analysis.per_chip.findIndex((c) => c.chip === chipName),
  );
  const shown = analysis.per_chip[shownIndex];
  // The tab that adds the chips together is for several chips; the dev preview shows it for one.
  const showAllTab = analysis.summed !== null && (analysis.per_chip.length >= 2 || previewing());
  const showAll = showAllTab && chipName === ALL_CHIPS;
  const switcher = shown && (
    <Tabs value={showAll ? ALL_CHIPS : shown.chip} onValueChange={setChipName}>
      <TabsList variant="line">
        {analysis.per_chip.map((c) => (
          <TabsTrigger key={c.chip} value={c.chip} className="after:bg-primary">
            {chipLabel(c.chip)}
          </TabsTrigger>
        ))}
        {showAllTab && (
          <TabsTrigger value={ALL_CHIPS} className="after:bg-primary">
            All chips
          </TabsTrigger>
        )}
      </TabsList>
    </Tabs>
  );
  return (
    <div className="space-y-4">
      <RecommendationCard
        title="Recommended input shaper"
        recommendation={selectedRecommendation(analysis, axisSelection)}
        axisSelection={axisSelection}
        selectionFailed={selectionFailed}
        datasetVibrations={axisSelection?.chip === null ? analysis.worst_case_vibrations : []}
        probePoints={meta.probe_points}
      />
      <EligibilityPanel
        analysis={analysis}
        probePoints={meta.probe_points}
        overrides={overrides}
        onOverridesChange={onOverridesChange}
        readOnly={readOnly}
      />
      {showAll && analysis.summed ? (
        <CombinedResult summed={analysis.summed} maxFreq={maxFreq} switcher={switcher} />
      ) : (
        shown && (
          <>
            <ChipResult
              chip={shown}
              switcher={switcher}
              snippets={snippets.perChip[shownIndex]}
              maxFreq={maxFreq}
              decisions={analysis.eligibility.decisions}
            />
            <SpectrogramPanel key={shown.chip} chip={shown} meta={meta} source={source} maxFreq={maxFreq} />
          </>
        )
      )}
    </div>
  );
}
