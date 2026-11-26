import type { ReactNode } from "react";

import { pointLabel } from "@/components/charts/options";
import { formatAccel, formatHz } from "@/lib/format";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { DatasetVibration } from "@/lib/generated/DatasetVibration";
import type { Profile } from "@/lib/generated/Profile";
import type { ProbePoint } from "@/lib/generated/ProbePoint";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { SourceChoice } from "@/lib/generated/SourceChoice";
import { Alert } from "@/ui-kit/Alert";
import { Field, Fields } from "@/ui-kit/Fields";
import { Panel } from "@/ui-kit/Panel";

import { pairSnippet } from "./pairSnippet";
import { axisSelectionOf, selectedRecommendation } from "./selectedRecommendation";
import { SelectionControls } from "./SelectionControls";
import { SnippetBlock } from "./SnippetBlock";

const MAX_ACCEL_HINT =
  "Above this acceleration the shaper rounds corners more than you may want. It is a suggestion, not a limit of your printer.";

/** What to tell about the damping ratio when the fit looked at a resonance. A fixed ratio needs no note. */
function dampingHintFor(settings: Recommendation["settings"]): string | undefined {
  if (settings.resonance_freq === null) return undefined;
  const at = `${formatHz(settings.resonance_freq)} Hz`;
  if (settings.damping_source === "Estimated") return `Estimated from the strongest resonance, at ${at}.`;
  if (settings.damping_source === "Fallback") {
    return `The strongest resonance, at ${at}, gave no estimate, so 0.1 was used.`;
  }
  return undefined;
}

const SOURCE_TEXT = { Estimated: "Estimated", Fallback: "Fell back to 0.1", Fixed: "Set" } as const;

const UNAVAILABLE_TEXT = {
  no_axis: "This session has no results for this axis.",
  no_recommendation: "No recommendation for this axis.",
  no_such_chip: "This chip has no results.",
  no_qualifying_chip: "No chip has usable X and Y results.",
} as const;

/** An axis the session has, with what the panel needs of its analysis. */
export interface PanelAxis {
  axis: Axis;
  /** Null while the analysis is not there, or when it failed. */
  analysis: Analysis | null;
  /** True while the analysis is being computed, which is not an unavailable result. */
  analysing?: boolean;
}

interface Props {
  /** The axes the session has. An axis it never had is hidden when the selection says it is absent. */
  axes: PanelAxis[];
  profile: Profile;
  choice: SourceChoice;
  chips: string[];
  /** The recommendation to show; null until the first one is computed. */
  selection: Selection | null;
  /** True while an analysis or the selection is being computed. */
  pending: boolean;
  selectionFailed?: boolean;
  onProfile: (profile: Profile) => void;
  onChoice: (choice: SourceChoice) => void;
  probePoints: ProbePoint[];
  actions?: ReactNode;
  footer?: ReactNode;
}

type Row =
  | { axis: Axis; kind: "pending" }
  | { axis: Axis; kind: "unavailable"; text: string }
  | {
      axis: Axis;
      kind: "ready";
      picked: Recommendation["all"][number];
      recommendation: Recommendation;
      datasetVibrations: DatasetVibration[];
    };

function rowOf(
  axis: Axis,
  member: PanelAxis | undefined,
  axisSelection: AxisSelection | null,
  pending: boolean,
): Row | null {
  if (member?.analysing || (pending && member)) return { axis, kind: "pending" };
  if (!member && (axisSelection === null || axisSelection.unavailable === "no_axis")) return null;
  if (axisSelection === null) return { axis, kind: "pending" };
  const recommendation = member?.analysis ? selectedRecommendation(member.analysis, axisSelection) : null;
  const { pick } = axisSelection;
  const picked =
    pick && recommendation ? recommendation.all.find((c) => c.name === pick.name && c.freq === pick.freq) : undefined;
  if (!member?.analysis || !recommendation || !picked) {
    return { axis, kind: "unavailable", text: UNAVAILABLE_TEXT[axisSelection.unavailable ?? "no_recommendation"] };
  }
  return {
    axis,
    kind: "ready",
    picked,
    recommendation,
    datasetVibrations: axisSelection.chip === null ? member.analysis.worst_case_vibrations : [],
  };
}

/**
 * The remaining vibrations of the picked shaper. For a worst case over several chips each chip
 * gets a line, the limiting one first and in the normal colour, the others muted.
 */
function RemainingVibrations({
  picked,
  recommendation,
  datasetVibrations,
  probePoints,
}: {
  picked: Recommendation["all"][number];
  recommendation: Recommendation;
  datasetVibrations: DatasetVibration[];
  probePoints: ProbePoint[];
}) {
  const { best } = recommendation;
  const isBest = picked.name === best.name && picked.freq === best.freq;
  const multiplePoints = new Set(datasetVibrations.map((v) => v.point)).size > 1;
  /** What each chip leaves behind with the picked shaper. */
  const figures = isBest
    ? datasetVibrations
    : datasetVibrations.map((v, i) => ({ ...v, vibrs: picked.dataset_vibrs[i] ?? v.vibrs }));
  if (figures.length <= 1) return <>{(picked.vibrs * 100).toFixed(1)}%</>;
  const largest = Math.max(...figures.map((v) => v.vibrs));
  const worstFirst = [...figures].sort((x, y) => y.vibrs - x.vibrs);
  return (
    <ul>
      {worstFirst.map((v) => (
        <li
          key={`${v.chip}-${v.point}`}
          data-limiting={v.vibrs === largest}
          className={v.vibrs === largest ? undefined : "text-muted-foreground"}
        >
          {(v.vibrs * 100).toFixed(1)}% ({v.chip}
          {multiplePoints && ` ${pointLabel(v.point, probePoints)}`})
        </li>
      ))}
    </ul>
  );
}

function AxisRow({ row, probePoints }: { row: Row; probePoints: ProbePoint[] }) {
  let body: ReactNode;
  if (row.kind === "pending") {
    body = (
      <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
        Choosing the recommendation…
      </p>
    );
  } else if (row.kind === "unavailable") {
    body = (
      <p role="status" className="text-sm">
        {row.text}
      </p>
    );
  } else {
    const { picked, recommendation, datasetVibrations } = row;
    const { settings } = recommendation;
    body = (
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        <p className="min-w-40 text-base leading-6 font-medium">
          {picked.name} at {formatHz(picked.freq)} Hz
        </p>
        <Fields className="min-w-0 flex-1 gap-y-3 sm:grid-cols-4 lg:grid-cols-4">
          <Field label="Remaining vibrations">
            <RemainingVibrations
              picked={picked}
              recommendation={recommendation}
              datasetVibrations={datasetVibrations}
              probePoints={probePoints}
            />
          </Field>
          <Field label="Smoothing">{picked.smoothing.toFixed(3)} mm</Field>
          <Field label="Max acceleration" hint={MAX_ACCEL_HINT}>
            {formatAccel(picked.max_accel)}
          </Field>
          <Field label="Damping ratio" hint={dampingHintFor(settings)}>
            {`${settings.damping_ratio.toFixed(3)} (${SOURCE_TEXT[settings.damping_source]})`}
          </Field>
        </Fields>
      </div>
    );
  }
  return (
    <fieldset className="flex min-w-0 gap-3 [&:not(:first-child)]:border-t [&:not(:first-child)]:pt-6">
      <legend className="sr-only">Axis {row.axis}</legend>
      <span aria-hidden="true" className="w-6 shrink-0 text-base leading-6 font-medium">
        {row.axis}
      </span>
      <div className="min-w-0 flex-1">{body}</div>
    </fieldset>
  );
}

export function RecommendationPanel({
  axes,
  profile,
  choice,
  chips,
  selection,
  pending,
  selectionFailed = false,
  onProfile,
  onChoice,
  probePoints,
  actions,
  footer,
}: Props) {
  const rows = (["X", "Y"] as const)
    .map((axis) =>
      rowOf(
        axis,
        axes.find((a) => a.axis === axis),
        axisSelectionOf(selection, axis, pending),
        pending,
      ),
    )
    .filter((row): row is Row => row !== null);
  const snippetOf = (axis: Axis) =>
    pending || selectionFailed ? null : (selection?.axes.find((a) => a.axis === axis)?.snippet ?? null);
  const x = snippetOf("X");
  const y = snippetOf("Y");
  const config = pairSnippet(x, y) ?? x ?? y;
  const atLimit = rows.filter(
    (row): row is Extract<Row, { kind: "ready" }> => row.kind === "ready" && row.recommendation.best_at_search_limit,
  );

  return (
    <Panel title="Recommended input shaper" action={actions}>
      <div className="space-y-6">
        <SelectionControls
          profile={profile}
          choice={choice}
          chips={chips}
          selection={selection}
          onProfile={onProfile}
          onChoice={onChoice}
        />
        {selectionFailed ? (
          <p role="alert" className="text-sm text-destructive">
            Could not compute the recommendation.
          </p>
        ) : (
          <>
            {atLimit.length > 0 && (
              <Alert tone="warning" variant="inline">
                <span className="block space-y-1">
                  {atLimit.map((row) => (
                    <span key={row.axis} className="block">
                      {atLimit.length > 1 && `Axis ${row.axis}: `}The best shaper for the lowest vibrations is at the
                      highest frequency tried, {formatHz(row.recommendation.best.freq)} Hz. The real resonance may be
                      higher. Run the test again with a higher end frequency.
                    </span>
                  ))}
                </span>
              </Alert>
            )}
            <div className="flex flex-col gap-6">
              {rows.map((row) => (
                <AxisRow key={row.axis} row={row} probePoints={probePoints} />
              ))}
            </div>
            {config && <SnippetBlock text={config} />}
          </>
        )}
        {footer}
      </div>
    </Panel>
  );
}
