import { type ReactNode, useState } from "react";

import type { AnalysisResult } from "@/analysis/protocol";
import { Tabs, TabsList, TabsTrigger } from "@mjonuschat/ui-kit/ui/tabs";
import { chipLabel } from "@/lib/format";
import type { Axis } from "@/lib/generated/Axis";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { SessionMeta } from "@/lib/generated/SessionMeta";
import type { SummedPsd } from "@/lib/generated/SummedPsd";
import { subheadingClass } from "@mjonuschat/ui-kit/CardLabel";

import { ChipResult } from "./ChipResult";
import { CombinedResult } from "./CombinedResult";
import { EligibilityPanel, hasDataIssues } from "./EligibilityPanel";
import { SuppliesRecommendation } from "./recommendedChips";
import { effectiveSettings } from "./fit";
import { type SpectrogramSource, SpectrogramPanel } from "./SpectrogramPanel";

const ALL_CHIPS = "*all-chips*";
/** The charts of the two axes follow each other. */
const LINK_GROUP = "axis-pair";

export interface PairColumn {
  axis: Axis;
  result: AnalysisResult | null;
  placeholder?: ReactNode;
  source: SpectrogramSource;
}

interface Props {
  columns: PairColumn[];
  meta: SessionMeta;
  overrides: string[];
  /** The chips whose data supplies the recommendation; their tabs are marked. */
  recommendedChips: string[];
  onOverridesChange?: (overrides: string[]) => void;
  readOnly?: boolean;
}

/**
 * The page lays the sections out one row each, X then Y. Cells carry `order` so that the grid puts
 * X and Y of a section side by side when it is wide, and X directly above Y when it is narrow.
 */
const rowOrder = (row: number, column: number) => row * 2 + column;

function Cell({ order, axis, children }: { order: number; axis: Axis; children: ReactNode }) {
  if (children === null || children === undefined || children === false) return null;
  // X always takes the left column and Y the right, so a section one axis lacks leaves its cell empty.
  const column = axis === "X" ? "@min-[1200px]:col-start-1" : "@min-[1200px]:col-start-2";
  return (
    <div className={`min-w-0 space-y-2 ${column}`} style={{ order }}>
      <p className={subheadingClass}>Axis {axis}</p>
      {children}
    </div>
  );
}

/** 1.05 times one axis's largest summed total up to `maxFreq`, so each axis scales to its own data. */
function combinedMax(summed: SummedPsd, maxFreq: number): number | undefined {
  const largest = Math.max(0, ...summed.psd.filter((_, i) => (summed.freq_bins[i] ?? 0) <= maxFreq));
  return largest > 0 ? largest * 1.05 : undefined;
}

/** The analysis of the chip called `name`, or `null` for an axis that has no such chip. */
function chipOf(result: AnalysisResult | null, name: string | null): { chip: ChipAnalysis; index: number } | null {
  const chips = result?.analysis.per_chip ?? [];
  const index = chips.findIndex((c) => c.chip === name);
  return index >= 0 ? { chip: chips[index], index } : null;
}

export function AxisPairResults({
  columns: given,
  meta,
  overrides,
  recommendedChips,
  onOverridesChange,
  readOnly,
}: Props) {
  // X is always the first column, whatever order the session recorded the axes in.
  const columns = [...given].sort((a, b) => a.axis.localeCompare(b.axis));
  const [chipName, setChipName] = useState<string | null>(null);
  const ready = columns.map((c) => c.result).filter((r): r is AnalysisResult => r !== null);
  const maxFreq = Math.max(200, ...ready.map((r) => effectiveSettings(r.analysis)?.max_freq ?? 0));

  const chipNames = [...new Set(ready.flatMap((r) => r.analysis.per_chip.map((c) => c.chip)))];
  const showAllTab = ready.some((r) => r.analysis.summed !== null && r.analysis.per_chip.length >= 2);
  const showAll = showAllTab && chipName === ALL_CHIPS;
  const activeName = showAll
    ? ALL_CHIPS
    : chipName !== null && chipNames.includes(chipName)
      ? chipName
      : (chipNames[0] ?? null);
  const shown = columns.map((c) => chipOf(c.result, showAll ? null : activeName));

  const chipTabs = chipNames.length > 0 && (
    <Tabs value={activeName ?? ""} onValueChange={setChipName}>
      <TabsList variant="line">
        {chipNames.map((name) => (
          <TabsTrigger key={name} value={name} className="after:bg-primary">
            {recommendedChips.includes(name) && <SuppliesRecommendation />}
            {chipLabel(name)}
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
    <div className="@container">
      <div className="grid grid-cols-1 gap-4 @min-[1200px]:grid-cols-2">
        {columns.map((column, i) => {
          const { axis, result, placeholder } = column;
          if (!result) {
            return (
              <Cell key={axis} order={rowOrder(0, i)} axis={axis}>
                {placeholder}
              </Cell>
            );
          }
          const { analysis, snippets } = result;
          const chosen = shown[i];
          return [
            <Cell key={`${axis}-quality`} order={rowOrder(0, i)} axis={axis}>
              {hasDataIssues(analysis) && (
                <EligibilityPanel
                  label={`Axis ${axis}`}
                  analysis={analysis}
                  probePoints={meta.probe_points}
                  overrides={overrides}
                  onOverridesChange={onOverridesChange}
                  readOnly={readOnly}
                />
              )}
            </Cell>,
            <Cell key={`${axis}-resonance`} order={rowOrder(2, i)} axis={axis}>
              {showAll && analysis.summed ? (
                <CombinedResult
                  summed={analysis.summed}
                  maxFreq={maxFreq}
                  switcher={null}
                  linkGroup={LINK_GROUP}
                  max={combinedMax(analysis.summed, maxFreq)}
                />
              ) : (
                chosen && (
                  <ChipResult
                    chip={chosen.chip}
                    switcher={null}
                    snippets={snippets.perChip[chosen.index]}
                    maxFreq={maxFreq}
                    decisions={analysis.eligibility.decisions}
                    linkGroup={LINK_GROUP}
                  />
                )
              )}
            </Cell>,
            <Cell key={`${axis}-spectrogram`} order={rowOrder(3, i)} axis={axis}>
              {!showAll && chosen && (
                <SpectrogramPanel
                  key={chosen.chip.chip}
                  chip={chosen.chip}
                  meta={meta}
                  source={column.source}
                  maxFreq={maxFreq}
                />
              )}
            </Cell>,
          ];
        })}
        {chipTabs && (
          <div className="min-w-0 @min-[1200px]:col-span-2" style={{ order: rowOrder(1, 0) }}>
            {chipTabs}
          </div>
        )}
      </div>
    </div>
  );
}
