import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";
import type { Unavailable } from "@/lib/generated/Unavailable";

/** The selection of one axis, or null while there is none to show. */
export function axisSelectionOf(selection: Selection | null, axis: Axis, pending: boolean): AxisSelection | null {
  return pending ? null : (selection?.axes.find((a) => a.axis === axis) ?? null);
}

/**
 * The recommendation the pick belongs to: the chip's, or the worst case for Combined. Null when
 * the axis has no pick.
 */
export function selectedRecommendation(analysis: Analysis, axisSelection: AxisSelection | null): Recommendation | null {
  if (!axisSelection || axisSelection.unavailable !== null) return null;
  if (axisSelection.chip === null) return analysis.worst_case;
  return analysis.per_chip.find((c) => c.chip === axisSelection.chip)?.recommendation ?? null;
}

/**
 * Why `axisSelection` has no usable pick, or null when it has one or the session simply does not
 * have the axis: that case is not a selection failure, so it does not disable an export.
 */
export function unavailableReason(axisSelection: AxisSelection | null): Unavailable | null {
  if (!axisSelection || axisSelection.unavailable === null || axisSelection.unavailable === "no_axis") return null;
  return axisSelection.unavailable;
}

/**
 * Why the report over `axes` cannot be built from the selection: the reason of the first axis, in
 * order, whose selection is unavailable. Null when no axis has one; an axis the session lacks is
 * not a failure.
 */
export function reportUnavailableReason(axes: Axis[], selection: Selection): Unavailable | null {
  return (
    axes
      .map((a) => unavailableReason(selection.axes.find((s) => s.axis === a) ?? null))
      .find((reason) => reason !== null) ?? null
  );
}
