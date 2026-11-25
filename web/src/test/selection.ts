import type { SelectJob } from "@/analysis/client";
import type { Analysis } from "@/lib/generated/Analysis";
import type { Axis } from "@/lib/generated/Axis";
import type { AxisSelection } from "@/lib/generated/AxisSelection";
import type { Recommendation } from "@/lib/generated/Recommendation";
import type { Selection } from "@/lib/generated/Selection";

/** The Klipper lines a fake selection reports for a recommendation's best shaper. */
export function fakeSnippet(rec: Recommendation, axis: Axis): string {
  const a = axis.toLowerCase();
  return `[input_shaper]\nshaper_type_${a}: ${rec.best.name}\nshaper_freq_${a}: ${rec.best.freq.toFixed(1)}\ndamping_ratio_${a}: 0.1\n`;
}

function picked(axis: Axis, chip: string | null, rec: Recommendation | null, contributors: string[]): AxisSelection {
  if (!rec) {
    return { axis, chip, pick: null, contributors: [], snippet: null, unavailable: "no_recommendation" };
  }
  return {
    axis,
    chip,
    pick: { name: rec.best.name, freq: rec.best.freq },
    contributors,
    snippet: fakeSnippet(rec, axis),
    unavailable: null,
  };
}

function missing(axis: Axis, chip: string | null, unavailable: AxisSelection["unavailable"]): AxisSelection {
  return { axis, chip, pick: null, contributors: [], snippet: null, unavailable };
}

const chipRecommendation = (a: Analysis, chip: string) =>
  a.per_chip.find((c) => c.chip === chip)?.recommendation ?? null;

/**
 * A stand-in for the worker's `select`: every profile picks the recommendation's best shaper, and
 * Best Y takes the first chip with a recommendation on both axes. It only serves tests that need
 * some selection to render.
 */
export async function fakeSelect(job: SelectJob): Promise<Selection> {
  const { profile, choice, x, y } = job;
  const sides: [Axis, Analysis | null][] = [
    ["X", x],
    ["Y", y],
  ];
  let bestY: string | null = null;
  if (choice === "best_y" && x && y) {
    bestY = y.per_chip.find((c) => chipRecommendation(x, c.chip) && c.recommendation)?.chip ?? null;
  }
  const axes = sides.map(([axis, a]): AxisSelection => {
    if (!a) return missing(axis, null, "no_axis");
    if (choice === "combined") {
      return picked(
        axis,
        null,
        a.worst_case,
        a.per_chip.map((c) => c.chip),
      );
    }
    if (choice === "best_y") {
      return bestY === null
        ? missing(axis, null, "no_qualifying_chip")
        : picked(axis, bestY, chipRecommendation(a, bestY), []);
    }
    if (!a.per_chip.some((c) => c.chip === choice.chip)) return missing(axis, choice.chip, "no_such_chip");
    return picked(axis, choice.chip, chipRecommendation(a, choice.chip), []);
  });
  return { profile, choice, best_y: bestY, axes };
}
