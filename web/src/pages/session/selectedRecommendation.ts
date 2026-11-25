import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";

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
