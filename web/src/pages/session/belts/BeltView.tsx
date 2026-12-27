import type { useBelts } from "@/analysis/useBelts";
import { Panel } from "@mjonuschat/ui-kit/Panel";
import { Waiting } from "@/components/Waiting";
import { EChart } from "@/components/charts/EChart";
import { WIDE_CHART } from "@/components/charts/size";
import { beltOverlayOption, beltScatterOption, beltSingleOption } from "@/components/charts/beltOptions";
import { Button } from "@mjonuschat/ui-kit/ui/button";
import type { BeltSide } from "@/lib/generated/BeltSide";
import type { BeltsAnalysis } from "@/lib/generated/BeltsAnalysis";
import { chipLabel } from "@/lib/format";

import { BeltOffsetTable } from "./BeltOffsetTable";
import type { BeltNames } from "./beltNames";
import { useChartTheme } from "@mjonuschat/ui-kit/chartTheme";
import { Alert } from "@mjonuschat/ui-kit/Alert";

/** Why a recording that is there gave no spectrum, or nothing when it did. */
function reasonsOf(side: BeltSide): string[] {
  if (side.decision?.decision === "Excluded") return side.decision.reasons;
  const dropped = side.decision?.dropped;
  return dropped ? [dropped] : side.failure ? [side.failure] : [];
}

function Profile({ analysis, names }: { analysis: BeltsAnalysis; names: BeltNames }) {
  const theme = useChartTheme();
  const { result, chip } = analysis;
  if (!result) return null;
  return (
    <>
      <EChart
        option={beltOverlayOption(result, theme, names)}
        label={`Belt overlay of ${chip}`}
        height={380}
        minWidth={WIDE_CHART}
        zoom
      />
      {result.offsets.length > 0 && <BeltOffsetTable offsets={result.offsets} />}
    </>
  );
}

function SideStatus({
  belt,
  side,
  chip,
  names,
  onInclude,
}: {
  belt: "a" | "b";
  names: BeltNames;
  side: BeltSide;
  chip: string;
  onInclude: () => void;
}) {
  const theme = useChartTheme();
  const name = names[belt];
  const label = `${name} (axis ${names[`${belt}Axis`]})`;
  if (!side.present) {
    return <p role="status" className="text-sm">{`Belt ${name} was not recorded.`}</p>;
  }
  if (side.spectrum) {
    return (
      <EChart
        option={beltSingleOption(side.spectrum, label, theme, belt)}
        label={`Belt ${label} of ${chip}`}
        height={380}
        zoom
      />
    );
  }
  const reasons = reasonsOf(side);
  return (
    <div role="status" className="space-y-2 text-sm">
      <p>{`Belt ${name} could not be used${reasons.length > 0 ? `: ${[...new Set(reasons)].join("; ")}` : ""}.`}</p>
      {side.decision?.decision === "Excluded" && (
        <Button type="button" variant="outline" size="sm" onClick={onInclude}>
          {`Include belt ${name} anyway`}
        </Button>
      )}
    </div>
  );
}

function Outcome({ analysis, names, onInclude }: { analysis: BeltsAnalysis; names: BeltNames; onInclude: () => void }) {
  if (analysis.result) return <Profile analysis={analysis} names={names} />;
  return (
    <>
      <p className="text-sm">There is no comparison without both belts.</p>
      {(["a", "b"] as const).map((belt) => (
        <SideStatus
          key={belt}
          belt={belt}
          side={analysis[`belt_${belt}`]}
          chip={analysis.chip}
          names={names}
          onInclude={onInclude}
        />
      ))}
    </>
  );
}

export function BeltView({
  chip,
  query,
  names,
  onInclude,
}: {
  names: BeltNames;
  chip: string;
  query: ReturnType<typeof useBelts>;
  onInclude: () => void;
}) {
  const theme = useChartTheme();
  const result = query.data?.result;
  return (
    <>
      <Panel title="Belt frequency profile" label={`Belt frequency profile of ${chipLabel(chip)}`}>
        {query.isPending ? (
          <Waiting>Comparing the belts of {chip}…</Waiting>
        ) : query.isError ? (
          <Alert tone="danger">The belt comparison failed: {query.error.message}</Alert>
        ) : (
          <Outcome analysis={query.data} names={names} onInclude={onInclude} />
        )}
      </Panel>
      {result && (
        <Panel title="Cross-belt comparison" label={`Cross-belt comparison of ${chipLabel(chip)}`}>
          {result.offsets.length === 0 && <p className="text-sm">No peaks were paired across the belts.</p>}
          <EChart
            option={beltScatterOption(result, theme, names)}
            label={`Cross-belt scatter of ${chip}`}
            height={380}
            minWidth={WIDE_CHART}
            zoom
          />
        </Panel>
      )}
    </>
  );
}
