import type { ReactNode } from "react";

import { Alert } from "@/ui-kit/Alert";
import { Field, Fields } from "@/ui-kit/Fields";
import { Panel } from "@/ui-kit/Panel";
import { pointLabel } from "@/components/charts/options";
import { formatAccel, formatHz } from "@/lib/format";
import type { CalibrationResult } from "@/lib/generated/CalibrationResult";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { DatasetVibration } from "@/lib/generated/DatasetVibration";
import type { ProbePoint } from "@/lib/generated/ProbePoint";
import type { Recommendation } from "@/lib/generated/Recommendation";

import { CopyButton } from "./CopyButton";
import { fitSettingFields } from "./fit";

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

interface Props {
  title: string;
  /** The recommendation the pick is one candidate of; null when the axis has none. */
  recommendation: Recommendation | null;
  /** What `core` picked for this axis and the `[input_shaper]` lines for it; null while pending. */
  axisSelection: AxisSelection | null;
  /** True when the selection could not be computed. */
  selectionFailed?: boolean;
  datasetVibrations?: DatasetVibration[];
  probePoints?: ProbePoint[];
}

export function SnippetBlock({ text }: { text: string }) {
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-muted p-3 pr-14 font-mono text-sm select-text">{text}</pre>
      <div className="absolute top-2 right-2 rounded-lg bg-muted">
        <CopyButton text={text} />
      </div>
    </div>
  );
}

interface ShaperProps {
  result: CalibrationResult;
  snippet: string | null;
  /** The fit's damping ratio, shown with the shaper's numbers. */
  damping: ReactNode;
  /** Where the ratio came from, when there is something to say. */
  dampingHint?: string;
  /** What each chip leaves behind, shown under the remaining vibrations. */
  byChip?: ReactNode;
  /** The fit's settings, shown as a second row of the same grid. */
  settings: Recommendation["settings"];
}

function Shaper({ result, snippet, damping, dampingHint, byChip, settings }: ShaperProps) {
  const columns = "sm:grid-cols-4 lg:grid-cols-4";
  return (
    <div className="space-y-3">
      <p className="text-xl font-semibold">
        {result.name} at {formatHz(result.freq)} Hz
      </p>
      <Fields className={columns}>
        <Field label="Remaining vibrations">
          {(result.vibrs * 100).toFixed(1)}%{byChip}
        </Field>
        <Field label="Smoothing">{result.smoothing.toFixed(3)} mm</Field>
        <Field label="Max acceleration" hint={MAX_ACCEL_HINT}>
          {formatAccel(result.max_accel)}
        </Field>
        <Field label="Damping ratio" hint={dampingHint}>
          {damping}
        </Field>
      </Fields>
      <Fields aria-label="Fit settings" className={columns}>
        {fitSettingFields(settings).map((f) => (
          <Field key={f.label} label={f.label}>
            {f.value}
          </Field>
        ))}
      </Fields>
      {snippet && <SnippetBlock text={snippet} />}
    </div>
  );
}

const UNAVAILABLE_TEXT = {
  no_axis: "This session has no results for this axis.",
  no_recommendation: "No recommendation for this axis.",
  no_such_chip: "This chip has no results.",
  no_qualifying_chip: "No chip has usable X and Y results.",
} as const;

export function RecommendationCard({
  title,
  recommendation,
  axisSelection,
  selectionFailed = false,
  datasetVibrations = [],
  probePoints = [],
}: Props) {
  if (axisSelection === null && selectionFailed) {
    return (
      <Panel title={title}>
        <p role="alert" className="text-sm">
          Could not compute the recommendation.
        </p>
      </Panel>
    );
  }
  if (axisSelection === null) {
    return (
      <Panel title={title}>
        <p role="status" aria-busy="true" className="text-sm text-muted-foreground">
          Choosing the recommendation…
        </p>
      </Panel>
    );
  }
  const { pick } = axisSelection;
  const picked =
    pick && recommendation ? recommendation.all.find((c) => c.name === pick.name && c.freq === pick.freq) : undefined;
  if (!recommendation || !picked) {
    const reason = axisSelection.unavailable ?? "no_recommendation";
    return (
      <Panel title={title}>
        <p role="status" className="text-sm">
          {UNAVAILABLE_TEXT[reason]}
        </p>
      </Panel>
    );
  }
  const { best, settings } = recommendation;
  const isBest = picked.name === best.name && picked.freq === best.freq;
  const multiplePoints = new Set(datasetVibrations.map((v) => v.point)).size > 1;
  /** What each chip leaves behind with the picked shaper. */
  const figures = isBest
    ? datasetVibrations
    : datasetVibrations.map((v, i) => ({ ...v, vibrs: picked.dataset_vibrs[i] ?? v.vibrs }));
  const largest = Math.max(0, ...figures.map((v) => v.vibrs));
  const byChip = figures.length > 1 && (
    <ul className="mt-1 flex flex-wrap font-sans text-xs text-muted-foreground [&>li:not(:last-child)]:after:mx-1.5 [&>li:not(:last-child)]:after:content-['·']">
      {figures.map((v) => (
        <li
          key={`${v.chip}-${v.point}`}
          data-limiting={v.vibrs === largest}
          className={v.vibrs === largest ? "font-medium text-foreground" : undefined}
        >
          {v.chip}
          {multiplePoints && ` ${pointLabel(v.point, probePoints)}`}: {(v.vibrs * 100).toFixed(1)}%
        </li>
      ))}
    </ul>
  );
  return (
    <Panel title={title}>
      {recommendation.best_at_search_limit && isBest && (
        <Alert tone="warning" variant="inline" className="mb-3">
          The best shaper, {formatHz(best.freq)} Hz, is the highest frequency tried. The real resonance may be higher.
          Run the test again with a higher end frequency.
        </Alert>
      )}
      <Shaper
        result={picked}
        snippet={axisSelection.snippet}
        damping={`${settings.damping_ratio.toFixed(3)} (${SOURCE_TEXT[settings.damping_source]})`}
        settings={settings}
        dampingHint={dampingHintFor(settings)}
        byChip={byChip}
      />
    </Panel>
  );
}
