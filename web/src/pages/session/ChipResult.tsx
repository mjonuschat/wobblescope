import { type ReactNode, useMemo, useState } from "react";

import { EXPANDED_CHART_HEIGHT, ExpandDialog } from "@/components/ExpandDialog";
import { Panel } from "@mjonuschat/ui-kit/Panel";
import { EChart } from "@/components/charts/EChart";
import { WIDE_CHART } from "@/components/charts/size";
import { hasShapedRow, psdOption } from "@/components/charts/options";
import { formatHz } from "@/lib/format";
import type { ChipAnalysis } from "@/lib/generated/ChipAnalysis";
import type { DatasetDecision } from "@/lib/generated/DatasetDecision";

import { ScaleDialog } from "./ScaleDialog";
import { ShaperTable } from "./ShaperTable";
import { useChartTheme } from "@mjonuschat/ui-kit/chartTheme";

interface Props {
  chip: ChipAnalysis;
  switcher: ReactNode;
  snippets: string[] | null;
  maxFreq: number;
  decisions: DatasetDecision[];
  /** Links the chart's tooltip and legend with the other charts of the group. */
  linkGroup?: string;
}

function ChipDetails({
  chip,
  snippets,
  maxFreq,
  decisions,
  maxScale,
  chartHeight,
  corner,
  linkGroup,
}: Omit<Props, "switcher"> & {
  /** The left axis of the PSD chart ends here; `null` scales it to the data. */
  maxScale: number | null;
  chartHeight?: number | string;
  corner?: ReactNode;
}) {
  const theme = useChartTheme();
  const rec = chip.recommendation;
  // The same option on a re-render keeps the legend choices.
  const option = useMemo(
    () => psdOption({ chip, recommendation: rec, maxFreq, maxScale, theme }),
    [chip, rec, maxFreq, maxScale, theme],
  );
  const reasons = decisions
    .filter((d) => d.chip === chip.chip)
    .flatMap((d) => (d.decision === "Excluded" ? d.reasons : d.dropped !== null ? [d.dropped] : []));
  return (
    <>
      <div className="relative">
        <EChart
          option={option}
          label={`PSD of ${chip.chip}${rec ? `, recommended ${rec.best.name} at ${formatHz(rec.best.freq)} Hz` : ""}`}
          height={chartHeight}
          minWidth={WIDE_CHART}
          legendSwitches={hasShapedRow(chip, rec) ? ["Axes", "Shapers", "Applied"] : ["Axes", "Shapers"]}
          group={linkGroup}
        />
        {corner && <div className="absolute top-0 right-0">{corner}</div>}
      </div>
      {rec ? (
        <ShaperTable recommendation={rec} snippets={snippets} />
      ) : (
        <p className="text-sm">
          No recommendation for this chip{reasons.length > 0 && `: ${[...new Set(reasons)].join("; ")}`}.
        </p>
      )}
    </>
  );
}

export function ChipResult({ chip, switcher, snippets, maxFreq, decisions, linkGroup }: Props) {
  // Where the vibration axis ends. `null` fits it to this chart's data.
  const [maxScale, setMaxScale] = useState<number | null>(null);
  const details = { chip, snippets, maxFreq, decisions, maxScale };
  const expand = (
    <ExpandDialog title={`Resonance and shapers: ${chip.chip}`}>
      <ChipDetails {...details} chartHeight={EXPANDED_CHART_HEIGHT} />
    </ExpandDialog>
  );
  return (
    <Panel title="Resonance and shapers" label={`Chip ${chip.chip}`}>
      {switcher}
      <ChipDetails
        {...details}
        linkGroup={linkGroup}
        corner={
          <div className="flex gap-2">
            <ScaleDialog value={maxScale} onChange={setMaxScale} />
            {chip.recommendation && expand}
          </div>
        }
      />
    </Panel>
  );
}
